import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { readYoutubePage, resolveYoutubeChannel } from "@/server/adapters/youtube";
import { syncYoutube } from "@/server/youtube-worker";
import { youtubeCursor } from "@/contracts/youtube";
import { POST as add } from "@/app/api/youtube/subscriptions/route";
import { GET as videos } from "@/app/api/videos/route";
import { PATCH as patch, DELETE as remove } from "@/app/api/sources/[id]/route";
import { DomainError } from "@/server/errors";
import type { NormalizedItem } from "@/contracts/sources";
vi.mock("@/server/adapters/youtube", () => ({ readYoutubePage: vi.fn(), resolveYoutubeChannel: vi.fn() }));
let owner: string, cookie: string, otherCookie: string;
const channelId = "UCi2GvcaxZCN-61a0co8Smnw";
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required.");
  for (const other of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({ body: { email: (other ? "youtube-other" : "youtube-owner") + "@example.test", password: "isolated-youtube-password-123", name: "YouTube test" }, asResponse: true });
    const identity = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (other) otherCookie = identity; else { owner = (await response.json()).user.id; cookie = identity; }
  }
});
beforeEach(() => { vi.mocked(readYoutubePage).mockReset(); vi.mocked(resolveYoutubeChannel).mockResolvedValue({ channelId, name: "频道", url: "https://www.youtube.com/channel/" + channelId, avatarUrl: null }); });
afterAll(async () => { await db.$disconnect(); });
const req = (path: string, method = "GET", body?: object, identity = cookie) => new Request("http://127.0.0.1:3000/api/" + path, { method, headers: { cookie: identity, origin: "http://127.0.0.1:3000", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
function item(index: number): NormalizedItem {
  const externalId = "YT" + String(index).padStart(9, "0");
  return { platform: "youtube", type: "video", externalId, originalUrl: "https://www.youtube.com/watch?v=" + externalId, title: "视频 " + index, description: "", publishedAt: new Date(Date.now() - 86400000), metrics: { likes: null, views: null, comments: null, duration: 60, dateApproximate: true } };
}
async function source() { return db.source.create({ data: { ownerId: owner, name: "频道", type: "youtube", url: "https://www.youtube.com/channel/" + channelId + "?test=" + crypto.randomUUID(), capabilities: {}, cursor: youtubeCursor.parse({ channelId }) } }); }
async function job(sourceId: string) {
  const queued = await db.jobRun.findFirst({ where: { ownerId: owner, status: "queued", payload: { path: ["sourceId"], equals: sourceId } } });
  const lease = { status: "running", fencingToken: 1, leaseExpiresAt: new Date(Date.now() + 90000) };
  return queued ? db.jobRun.update({ where: { id: queued.id }, data: lease }) : db.jobRun.create({ data: { ownerId: owner, type: "source.sync", payload: { sourceId }, operationKey: crypto.randomUUID(), inputHash: crypto.randomUUID(), ...lease } });
}
function page(items: NormalizedItem[], nextToken: string | null = null) { return { items, hasNext: !!nextToken, nextToken, clientVersion: "public-client", visitorData: "", rawCount: items.length, unavailable: false }; }

describe("YouTube subscription import and unified reader", () => {
  it("finishes each selected tab independently and resumes the second tab after a failure", async () => {
    const s = await source();
    await db.source.update({ where: { id: s.id }, data: { cursor: youtubeCursor.parse({ channelId, sections: ["videos", "streams"] }) } });
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(7000)]));
    await syncYoutube(await job(s.id), new AbortController().signal);
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ sectionIndex: 1, nextToken: null, completedSections: ["videos"], historyComplete: false });
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(7001)], "stream-page2"));
    await syncYoutube(await job(s.id), new AbortController().signal);
    vi.mocked(readYoutubePage).mockRejectedValue(new DomainError("RATE_LIMITED", "限流", 429));
    await expect(syncYoutube(await job(s.id), new AbortController().signal)).rejects.toThrow("限流");
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ sectionIndex: 1, nextToken: "stream-page2", completedSections: ["videos"] });
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(7002)]));
    await syncYoutube(await job(s.id), new AbortController().signal);
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ sectionIndex: 0, nextToken: null, completedSections: ["videos", "streams"], historyComplete: true, imported: 3 });
  });
  it("changes selections without deleting saved videos and rejects stale in-flight results", async () => {
    const s = await source();
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(7100)])); await syncYoutube(await job(s.id), new AbortController().signal);
    const stored = await db.contentItem.findFirstOrThrow({ where: { ownerId: owner, externalId: item(7100).externalId } });
    await db.itemState.update({ where: { itemId: stored.id }, data: { saved: true, readState: "read" } });
    vi.mocked(readYoutubePage).mockImplementation(async () => {
      expect((await patch(req("sources/" + s.id, "PATCH", { youtubeSections: ["streams", "videos"] }))).status).toBe(200);
      return page([item(7101)]);
    });
    await expect(syncYoutube(await job(s.id), new AbortController().signal)).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    const updated = await db.source.findUniqueOrThrow({ where: { id: s.id } });
    expect(youtubeCursor.parse(updated.cursor)).toMatchObject({ sections: ["videos", "streams"], sectionIndex: 0, completedSections: [], nextToken: null, historyComplete: false });
    expect(await db.contentItem.findUnique({ where: { id: stored.id } })).toMatchObject({ deletedAt: null });
    expect(await db.itemState.findUnique({ where: { itemId: stored.id } })).toMatchObject({ saved: true, readState: "read" });
    expect(await db.contentItem.count({ where: { sources: { some: { sourceId: s.id } } } })).toBe(1);
    for (const youtubeSections of [[], ["invalid"], ["videos", "videos"]]) expect((await patch(req("sources/" + s.id, "PATCH", { youtubeSections }))).status).toBe(400);
    expect((await patch(req("sources/" + s.id, "PATCH", { youtubeSections: ["shorts"] }, otherCookie))).status).toBe(404);
  });
  it("canonicalizes a handle to a channel and deduplicates subscriptions and queued jobs", async () => {
    const a = await (await add(req("youtube/subscriptions", "POST", { url: "https://www.youtube.com/@Notorious_3cm/featured" }))).json();
    const b = await (await add(req("youtube/subscriptions", "POST", { url: "https://www.youtube.com/channel/" + channelId }))).json();
    expect(a.source.type).toBe("youtube"); expect(a.source.cursor.sections).toEqual(["videos"]); expect(a.source.id).toBe(b.source.id); expect(a.jobRunId).toBe(b.jobRunId);
    expect((await add(req("youtube/subscriptions", "POST", { url: "https://www.youtube.com/@Notorious_3cm" }, ""))).status).toBe(401);
  });
  it("imports beyond 100 videos, commits every page and preserves saved state on updates", async () => {
    const s = await source();
    vi.mocked(readYoutubePage).mockResolvedValue(page(Array.from({ length: 100 }, (_, i) => item(i)), "page2"));
    await syncYoutube(await job(s.id), new AbortController().signal);
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(100)]));
    await syncYoutube(await job(s.id), new AbortController().signal);
    expect(vi.mocked(readYoutubePage).mock.calls.at(-1)?.[0].nextToken).toBe("page2");
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ imported: 101, nextToken: null, historyComplete: true });
    const stored = await db.contentItem.findFirstOrThrow({ where: { ownerId: owner, externalId: item(0).externalId } });
    await db.itemState.update({ where: { itemId: stored.id }, data: { saved: true, readState: "read" } });
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(0)], "unused"));
    await syncYoutube(await job(s.id), new AbortController().signal);
    expect(await db.itemState.findUnique({ where: { itemId: stored.id } })).toMatchObject({ saved: true, readState: "read" });
    expect((await (await videos(req("videos?platform=youtube&sourceId=" + s.id))).json()).total).toBe(101);
    expect((await (await videos(req("videos?platform=bilibili&sourceId=" + s.id))).json()).total).toBe(0);
  });
  it("retains the exact committed cursor on access failure", async () => {
    const s = await source();
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(200)], "resume-here")); await syncYoutube(await job(s.id), new AbortController().signal);
    vi.mocked(readYoutubePage).mockRejectedValue(new DomainError("RATE_LIMITED", "受限", 429));
    await expect(syncYoutube(await job(s.id), new AbortController().signal)).rejects.toThrow("受限");
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ imported: 1, nextToken: "resume-here", historyComplete: false });
  });
  it("rolls back a cursor cycle and ignores results fetched before a settings change", async () => {
    const s = await source();
    await db.source.update({ where: { id: s.id }, data: { cursor: youtubeCursor.parse({ channelId, nextToken: "same", recentTokens: ["same"] }) } });
    vi.mocked(readYoutubePage).mockResolvedValue(page([item(300)], "same"));
    await expect(syncYoutube(await job(s.id), new AbortController().signal)).rejects.toMatchObject({ code: "YOUTUBE_CURSOR_STALLED" });
    expect(await db.contentItem.count({ where: { sources: { some: { sourceId: s.id } } } })).toBe(0);
    vi.mocked(readYoutubePage).mockImplementation(async () => { await patch(req("sources/" + s.id, "PATCH", { historyDays: 7 })); return page([item(301)]); });
    await expect(syncYoutube(await job(s.id), new AbortController().signal)).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ nextToken: null, historyComplete: false });
  });
  it("stops at the history boundary without treating an unknown date as old", async () => {
    const s = await source(); await db.source.update({ where: { id: s.id }, data: { historyDays: 7 } });
    vi.mocked(readYoutubePage).mockResolvedValue(page([{ ...item(400), publishedAt: null }], "next")); await syncYoutube(await job(s.id), new AbortController().signal);
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor).historyComplete).toBe(false);
    vi.mocked(readYoutubePage).mockResolvedValue(page([{ ...item(401), publishedAt: new Date(Date.now() - 30 * 86400000) }], "old")); await syncYoutube(await job(s.id), new AbortController().signal);
    expect(youtubeCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ imported: 1, historyComplete: true, nextToken: null });
  });
  it("isolates owners and requires explicit unsubscribe confirmation", async () => {
    const s = await source(); vi.mocked(readYoutubePage).mockResolvedValue(page([item(500)])); await syncYoutube(await job(s.id), new AbortController().signal);
    expect((await (await videos(req("videos?sourceId=" + s.id, "GET", undefined, otherCookie))).json()).total).toBe(0);
    expect((await remove(req("sources/" + s.id, "DELETE", { confirmed: true }, otherCookie))).status).toBe(404);
    expect((await remove(req("sources/" + s.id, "DELETE", {}))).status).toBe(400);
    expect((await remove(req("sources/" + s.id, "DELETE", { confirmed: true }))).status).toBe(200);
    expect((await (await videos(req("videos?sourceId=" + s.id))).json()).total).toBe(0);
  });
});
