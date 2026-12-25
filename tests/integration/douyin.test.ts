import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { readDouyinPage, closeDouyinSession } from "@/server/douyin-browser";
import { syncDouyin } from "@/server/douyin-worker";
import { douyinCursor } from "@/contracts/douyin";
import { POST as add } from "@/app/api/douyin/subscriptions/route";
import { POST as rescan } from "@/app/api/douyin/subscriptions/[id]/rescan/route";
import { GET as videos } from "@/app/api/videos/route";
import { DomainError } from "@/server/errors";
import type { NormalizedItem } from "@/contracts/sources";
vi.mock("@/server/douyin-browser", () => ({ readDouyinPage: vi.fn(), closeDouyinSession: vi.fn().mockResolvedValue(undefined) }));
let owner: string, cookie: string, otherCookie: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required.");
  for (const other of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({ body: { email: (other ? "douyin-other" : "douyin-owner") + "@example.test", password: "isolated-douyin-password-123", name: "Douyin test" }, asResponse: true });
    const cookies = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (other) otherCookie = cookies;
    else { owner = (await response.json()).user.id; cookie = cookies; }
  }
});
beforeEach(() => { vi.mocked(readDouyinPage).mockReset(); vi.mocked(closeDouyinSession).mockClear(); });
afterAll(async () => { await db.$disconnect(); });
const req = (path: string, method = "GET", body?: object, identity = cookie) => new Request("http://127.0.0.1:3000/api/" + path, { method, headers: { cookie: identity, origin: "http://127.0.0.1:3000", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
function item(index: number): NormalizedItem {
  const externalId = String(7600000000000000000n + BigInt(index));
  return { platform: "douyin", type: "video", externalId, originalUrl: "https://www.douyin.com/video/" + externalId, title: "作品 " + index, description: "", publishedAt: new Date(Date.now() - 86400000), metrics: { likes: index, views: null, comments: null, duration: 60 } };
}
async function source() {
  const secUid = "MS4wLjABAAAA_" + crypto.randomUUID();
  return db.source.create({ data: { ownerId: owner, name: "抖音博主 test", type: "douyin", url: "https://www.douyin.com/user/" + secUid, capabilities: {}, cursor: douyinCursor.parse({ secUid }) } });
}
async function job(sourceId: string) {
  const queued = await db.jobRun.findFirst({ where: { ownerId: owner, status: "queued", payload: { path: ["sourceId"], equals: sourceId } } });
  const lease = { status: "running", fencingToken: 1, leaseExpiresAt: new Date(Date.now() + 90000) };
  return queued ? db.jobRun.update({ where: { id: queued.id }, data: lease }) : db.jobRun.create({ data: { ownerId: owner, type: "source.sync", payload: { sourceId }, operationKey: crypto.randomUUID(), inputHash: crypto.randomUUID(), ...lease } });
}
function mockPage(items: NormalizedItem[], hasNext: boolean, nextCursor: string) {
  vi.mocked(readDouyinPage).mockResolvedValue({ items, hasNext, nextCursor, name: "真实博主", avatarUrl: null });
}
describe("Douyin resumable import and unified video browsing", () => {
  it("subscribes only to an identified creator and enqueues once", async () => {
    const url = "https://www.douyin.com/user/MS4wLjABAAAA_subscription";
    const first = await add(req("douyin/subscriptions", "POST", { url: url + "?from=share", name: "测试抖音" }));
    expect(first.status).toBe(200);
    const a = await first.json();
    const b = await (await add(req("douyin/subscriptions", "POST", { url }))).json();
    expect(b.source.id).toBe(a.source.id);
    expect(b.jobRunId).toBe(a.jobRunId);
    expect(await db.jobOutbox.count({ where: { jobRunId: a.jobRunId } })).toBe(1);
    expect((await add(req("douyin/subscriptions", "POST", { url: "https://www.douyin.com/search/杨竹筠" }))).status).toBe(400);
  });
  it("imports more than 100 works and continues past an all-duplicate pinned page", async () => {
    const s = await source();
    for (let p = 0; p < 7; p++) {
      mockPage(Array.from({ length: p === 6 ? 1 : 20 }, (_, i) => item(p * 20 + i)), p < 6, String(p + 1));
      await syncDouyin(await job(s.id), new AbortController().signal);
    }
    expect(douyinCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ imported: 121, historyComplete: true, nextCursor: "0" });
    const saved = await db.contentItem.findFirstOrThrow({ where: { ownerId: owner, externalId: item(0).externalId } });
    await db.itemState.update({ where: { itemId: saved.id }, data: { saved: true, readState: "read" } });
    mockPage([item(0)], true, "500");
    await syncDouyin(await job(s.id), new AbortController().signal);
    expect(douyinCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor).nextCursor).toBe("500");
    mockPage([item(121)], false, "0");
    await syncDouyin(await job(s.id), new AbortController().signal);
    expect(await db.contentItem.count({ where: { sources: { some: { sourceId: s.id } } } })).toBe(122);
    expect(await db.itemState.findUnique({ where: { itemId: saved.id } })).toMatchObject({ saved: true, readState: "read" });
    expect(vi.mocked(closeDouyinSession)).toHaveBeenCalled();
  });
  it("keeps committed progress through access failure and resumes at the exact cursor", async () => {
    const s = await source();
    mockPage([item(200)], true, "1711000000000");
    await syncDouyin(await job(s.id), new AbortController().signal);
    const next = await job(s.id);
    vi.mocked(readDouyinPage).mockRejectedValue(new DomainError("DOUYIN_ACCESS_REQUIRED", "需要登录"));
    await expect(syncDouyin(next, new AbortController().signal)).rejects.toThrow("需要登录");
    expect(douyinCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ imported: 1, nextCursor: "1711000000000", historyComplete: false });
    mockPage([item(201)], false, "0");
    await syncDouyin(next, new AbortController().signal);
    expect(vi.mocked(readDouyinPage).mock.calls.at(-1)?.[2]).toBe("1711000000000");
  });
  it("rolls back cursor loops and rejects stale results after settings change", async () => {
    const s = await source();
    await db.source.update({ where: { id: s.id }, data: { cursor: douyinCursor.parse({ secUid: douyinCursor.parse(s.cursor).secUid, nextCursor: "50", recentCursors: ["50", "60"] }) } });
    mockPage([item(300)], true, "60");
    await expect(syncDouyin(await job(s.id), new AbortController().signal)).rejects.toMatchObject({ code: "DOUYIN_CURSOR_STALLED" });
    expect(await db.contentItem.count({ where: { sources: { some: { sourceId: s.id } } } })).toBe(0);
    vi.mocked(readDouyinPage).mockImplementation(async () => {
      await db.source.update({ where: { id: s.id }, data: { cursor: { ...douyinCursor.parse(s.cursor), generation: 10 } } });
      return { items: [item(301)], hasNext: false, nextCursor: "0", name: "", avatarUrl: null };
    });
    await expect(syncDouyin(await job(s.id), new AbortController().signal)).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    expect(await db.contentItem.count({ where: { sources: { some: { sourceId: s.id } } } })).toBe(0);
  });
  it("isolates owners, filters platforms, and protects rescan from concurrent jobs", async () => {
    const s = await source();
    mockPage([item(400)], false, "0");
    await syncDouyin(await job(s.id), new AbortController().signal);
    expect((await (await videos(req("videos?platform=douyin&sourceId=" + s.id))).json()).total).toBe(1);
    expect((await (await videos(req("videos?platform=bilibili&sourceId=" + s.id))).json()).total).toBe(0);
    expect((await (await videos(req("videos?sourceId=" + s.id, "GET", undefined, otherCookie))).json()).total).toBe(0);
    expect((await videos(req("videos", "GET", undefined, ""))).status).toBe(401);
    expect((await rescan(req("douyin/subscriptions/" + s.id + "/rescan", "POST", {}, otherCookie))).status).toBe(404);
    expect((await rescan(req("douyin/subscriptions/" + s.id + "/rescan", "POST", {}))).status).toBe(200);
    expect((await rescan(req("douyin/subscriptions/" + s.id + "/rescan", "POST", {}))).status).toBe(409);
    expect(douyinCursor.parse((await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor)).toMatchObject({ nextCursor: "0", historyComplete: false });
  });
  it("does not commit a page after pause or cancellation", async () => {
    const s = await source(), run = await job(s.id);
    vi.mocked(readDouyinPage).mockImplementation(async () => { await db.source.update({ where: { id: s.id }, data: { status: "paused" } }); return { items: [item(500)], hasNext: false, nextCursor: "0", name: "", avatarUrl: null }; });
    await expect(syncDouyin(run, new AbortController().signal)).rejects.toMatchObject({ code: "SOURCE_NOT_ACTIVE" });
    await db.source.update({ where: { id: s.id }, data: { status: "active" } });
    await db.jobRun.update({ where: { id: run.id }, data: { cancelRequestedAt: new Date() } });
    mockPage([item(500)], false, "0");
    await expect(syncDouyin(run, new AbortController().signal)).rejects.toMatchObject({ code: "JOB_CANCELLED" });
    expect(await db.contentItem.count({ where: { sources: { some: { sourceId: s.id } } } })).toBe(0);
  });
});
