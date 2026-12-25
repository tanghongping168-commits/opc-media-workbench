import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { readXPublicPage } from "@/server/adapters/x";
import { collectXSource, readXCursor } from "@/server/x-reader";
import { POST as add } from "@/app/api/x/subscriptions/route";
import { GET as feed } from "@/app/api/x/posts/route";
import { PATCH as settings } from "@/app/api/x/subscriptions/[id]/route";
import { PATCH as state } from "@/app/api/items/[id]/state/route";
import { GET as media } from "@/app/api/x/media/route";
import { streamMedia } from "@/server/media-stream";
import { readXTimeline } from "@/server/x-session";
import { DomainError } from "@/server/errors";
import type { XPost, XPublicPage } from "@/contracts/x";
vi.mock("@/server/adapters/x", async original => ({ ...await original<typeof import("@/server/adapters/x")>(), readXPublicPage: vi.fn() }));
vi.mock("@/server/media-stream", () => ({ streamMedia: vi.fn() }));
vi.mock("@/server/x-session", () => ({ readXTimeline: vi.fn() }));
let owner: string, cookie: string, other: string;
const req = (path: string, method = "GET", body?: object, identity = cookie) => new Request("http://127.0.0.1:3000/api/" + path, { method, headers: { cookie: identity, origin: "http://127.0.0.1:3000", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required.");
  for (const second of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({ body: { email: (second ? "x-other" : "x-owner") + "@example.test", password: "isolated-x-password-123", name: "X test" }, asResponse: true });
    const identity = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (second) other = identity; else { owner = (await response.json()).user.id; cookie = identity; }
  }
});
afterAll(async () => { await db.$disconnect(); });
const profile = { handle: "example", name: "真实作者", avatarUrl: null, url: "https://x.com/example" };
function post(id: string, kind: XPost["kind"] = "original"): XPost {
  return { postId: id, url: profile.url + "/status/" + id, author: profile.name, handle: profile.handle, avatarUrl: null, text: "真实正文 " + id, links: [], publishedAt: new Date(Date.now() - 86400000).toISOString(), media: [], truncated: false, quote: null, pinned: false, kind };
}
function page(posts: XPost[]): XPublicPage { return { profile, posts, coverage: "public_page", fetchedAt: new Date().toISOString() }; }
beforeEach(async () => {
  vi.mocked(readXPublicPage).mockReset();
  vi.mocked(readXTimeline).mockReset().mockResolvedValue(null);
  vi.mocked(streamMedia).mockReset();
  await db.contentItem.deleteMany({ where: { ownerId: owner } });
  await db.source.deleteMany({ where: { ownerId: owner } });
});
async function create(posts: XPost[]) {
  vi.mocked(readXPublicPage).mockResolvedValue(page(posts));
  const response = await add(req("x/subscriptions", "POST", { url: profile.url }));
  expect(response.status).toBe(200); return await response.json() as { sourceId: string; discovered: number; matched: number };
}
describe("X public post collection", () => {
  it("resumes owned history, preserves cursor after failure, and restarts pagination after settings change", async () => {
    const result = await create([post("701")]);
    const batch: XPublicPage = { ...page([post("701"), post("702")]), coverage: "authenticated_timeline", history: { nextCursor: "next-history-page", pageCount: 3, stopReason: "batch_limit" } };
    vi.mocked(readXTimeline).mockResolvedValue(batch);
    await collectXSource(owner, result.sourceId);
    expect(readXCursor((await db.source.findUniqueOrThrow({ where: { id: result.sourceId } })).cursor)).toMatchObject({ coverage: "authenticated_timeline", historyCursor: "next-history-page", historyPages: 3 });
    vi.mocked(readXTimeline).mockRejectedValue(new DomainError("X_TIMELINE_UNAVAILABLE", "登录状态已失效", 502));
    await expect(collectXSource(owner, result.sourceId)).rejects.toThrow("登录状态已失效");
    expect(vi.mocked(readXTimeline).mock.lastCall?.slice(0, 4)).toEqual([owner, "example", expect.objectContaining({ days: 30 }), "next-history-page"]);
    expect(readXCursor((await db.source.findUniqueOrThrow({ where: { id: result.sourceId } })).cursor).historyCursor).toBe("next-history-page");
    expect(await db.contentItem.count({ where: { ownerId: owner, platform: "x" } })).toBe(2);
    const response = await (await feed(req("x/posts"))).json();
    expect(response.sources[0]).toMatchObject({ historyPending: true, coverage: "authenticated_timeline" });
    expect(response.sources[0]).not.toHaveProperty("historyCursor");
    await settings(req("x/subscriptions/" + result.sourceId, "PATCH", { days: 90 }));
    expect(readXCursor((await db.source.findUniqueOrThrow({ where: { id: result.sourceId } })).cursor)).toMatchObject({ historyCursor: null, historyPages: 0, days: 90 });
  });
  it("imports once, excludes old posts and replies by default, and preserves reading state on refresh", async () => {
    const old = { ...post("100"), pinned: true, publishedAt: new Date(Date.now() - 400 * 86400000).toISOString() };
    const result = await create([post("101"), post("102", "reply"), old]);
    expect(result).toMatchObject({ discovered: 3, matched: 1 });
    const item = await db.contentItem.findFirstOrThrow({ where: { ownerId: owner, platform: "x", externalId: "101" } });
    expect((await state(req("items/" + item.id + "/state", "PATCH", { saved: true, later: true, readState: "read" }))).status).toBe(200);
    vi.mocked(readXPublicPage).mockResolvedValue(page([{ ...post("101"), text: "更新的正文" }]));
    await collectXSource(owner, result.sourceId);
    expect(await db.contentItem.count({ where: { ownerId: owner, platform: "x", externalId: "101" } })).toBe(1);
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toMatchObject({ saved: true, later: true, readState: "read" });
    const response = await (await feed(req("x/posts"))).json();
    expect(response.posts.find((p: { postId: string }) => p.postId === "101")).toMatchObject({ text: "更新的正文", saved: true, later: true, read: true });
    expect(response.sources[0]).toMatchObject({ rawCount: 1, matchedCount: 1, coverage: "public_page" });
  });
  it("isolates owners and validates settings without deleting content", async () => {
    const result = await create([post("201")]);
    expect((await (await feed(req("x/posts", "GET", undefined, other))).json()).posts).toHaveLength(0);
    expect((await add(req("x/subscriptions", "POST", { url: profile.url }, ""))).status).toBe(401);
    expect((await settings(req("x/subscriptions/" + result.sourceId, "PATCH", { postKinds: [] }))).status).toBe(400);
    expect((await settings(req("x/subscriptions/" + result.sourceId, "PATCH", {}, other))).status).toBe(404);
    expect((await settings(req("x/subscriptions/" + result.sourceId, "PATCH", { postKinds: ["quote"], mediaKinds: ["video"] }))).status).toBe(200);
    expect(await db.contentItem.findFirst({ where: { ownerId: owner, externalId: "201", platform: "x" } })).not.toBeNull();
    expect(readXCursor((await db.source.findUniqueOrThrow({ where: { id: result.sourceId } })).cursor).postKinds).toEqual(["quote"]);
  });
  it("rejects stale fetched results after settings change and retains content after network failure", async () => {
    const result = await create([post("301")]);
    await settings(req("x/subscriptions/" + result.sourceId, "PATCH", {}));
    vi.mocked(readXPublicPage).mockImplementation(async () => {
      await settings(req("x/subscriptions/" + result.sourceId, "PATCH", { days: 7 })); return page([post("302")]);
    });
    await expect(collectXSource(owner, result.sourceId)).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    expect(await db.contentItem.findFirst({ where: { ownerId: owner, platform: "x", externalId: "302" } })).toBeNull();
    vi.mocked(readXPublicPage).mockRejectedValue(new DomainError("X_PUBLIC_PAGE_UNAVAILABLE", "需要验证", 502));
    await expect(collectXSource(owner, result.sourceId)).rejects.toThrow("需要验证");
    expect(await db.source.findUnique({ where: { id: result.sourceId } })).toMatchObject({ health: "degraded", lastError: "需要验证" });
    expect(await db.contentItem.findFirst({ where: { ownerId: owner, platform: "x", externalId: "301" } })).not.toBeNull();
  });
  it("streams only an owned post's stored media variant and forwards byte ranges", async () => {
    const video = post("401");
    const high = "https://video.twimg.com/amplify_video/999/vid/1920x1080/high.mp4";
    const low = "https://video.twimg.com/amplify_video/999/vid/1280x720/low.mp4";
    video.media = [{ id: "401-video-0", kind: "video", url: high, poster: null, width: 1920, height: 1080, alt: "视频", variants: [{ url: high, bitrate: 2000, width: 1920, height: 1080 }, { url: low, bitrate: 1000, width: 1280, height: 720 }] }];
    await create([video]);
    const item = await db.contentItem.findFirstOrThrow({ where: { ownerId: owner, platform: "x", externalId: "401" } });
    const path = `x/media?itemId=${item.id}&mediaId=401-video-0&variant=1`;
    vi.mocked(streamMedia).mockResolvedValue(new Response("bytes", { status: 206 }));
    const request = req(path); request.headers.set("Range", "bytes=100-199");
    expect((await media(request)).status).toBe(206);
    expect(vi.mocked(streamMedia).mock.calls[0].slice(0, 3)).toEqual([[low], "x", "bytes=100-199"]);
    expect((await media(req(path, "GET", undefined, other))).status).toBe(404);
    expect((await media(req(path, "GET", undefined, ""))).status).toBe(401);
    expect((await media(req(path.replace("variant=1", "variant=29")))).status).toBe(404);
  });
});
