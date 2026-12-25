import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { readBiliPlayback } from "@/server/playback-sources";
import { streamMedia } from "@/server/media-stream";
import { GET as playback } from "@/app/api/videos/[id]/playback/route";
import { GET as stream } from "@/app/api/videos/[id]/stream/route";
import { GET as manifest } from "@/app/api/videos/[id]/manifest/route";
import { grantVideoPreview } from "@/server/video-preview";
import { parseRelated } from "@/server/watch-parsers";
import { GET as watch } from "@/app/api/videos/[id]/watch/route";
import { safeFetch } from "@/server/extraction/safe-fetch";
vi.mock("@/server/bilibili-wbi", () => ({ publicWbiQuery: vi.fn(async (params: Record<string, string>) => new URLSearchParams(params).toString()) }));
vi.mock("@/server/extraction/safe-fetch", async importOriginal => ({ ...(await importOriginal<typeof import("@/server/extraction/safe-fetch")>()), safeFetch: vi.fn() }));
vi.mock("@/server/playback-sources", async importOriginal => ({ ...(await importOriginal<typeof import("@/server/playback-sources")>()), readBiliPlayback: vi.fn() }));
vi.mock("@/server/media-stream", async importOriginal => ({ ...(await importOriginal<typeof import("@/server/media-stream")>()), streamMedia: vi.fn() }));
let owner: string, cookie: string, otherCookie: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required.");
  for (const other of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({ body: { email: (other ? "playback-other" : "playback-owner") + "@example.test", password: "isolated-playback-password-123", name: "Playback" }, asResponse: true });
    const cookies = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (other) otherCookie = cookies;
    else { owner = (await response.json()).user.id; cookie = cookies; }
  }
});
afterAll(async () => { await db.$disconnect(); });
beforeEach(() => {
  vi.mocked(safeFetch).mockReset();
  vi.mocked(readBiliPlayback).mockReset().mockResolvedValue({ urls: ["https://upos-sz-mirrorcosov.bilivideo.com/test.mp4"], quality: "64", label: "720P", width: 1920, height: 1080, duration: 60, qualities: [{ id: "64", label: "720P" }, { id: "16", label: "360P" }] });
  vi.mocked(streamMedia).mockReset().mockImplementation(async () => new Response("sample", { status: 206, headers: { "content-range": "bytes 10-15/100", "content-type": "video/mp4" } }));
});
const req = (path: string, identity = cookie, headers: Record<string, string> = {}) => new Request("http://127.0.0.1:3000/api/videos/" + path, { headers: { cookie: identity, ...headers } });
async function item() {
  const externalId = "BV" + crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  return db.contentItem.create({ data: { ownerId: owner, title: "Playback test", type: "video", platform: "bilibili", externalId, originalUrl: "https://www.bilibili.com/video/" + externalId, canonicalUrl: "https://test.invalid/" + crypto.randomUUID(), tags: [], publishedAt: new Date() } });
}
describe("private native playback routes", () => {
  it("labels partial popular comments when the main public interface is unavailable", async () => {
    const video = await item();
    await db.contentItem.update({ where: { id: video.id }, data: { externalId: "BV1Co76z7EyG" } });
    const rejected = JSON.stringify({ code: -352, message: "unavailable" });
    const partial = JSON.stringify({ code: 0, data: { page: { count: 111, num: 1, size: 20 }, replies: [{ rpid_str: "456", ctime: 1791808530, member: { uname: "Viewer" }, content: { message: "Public reply" } }] } });
    const response = (text: string) => ({ text, bytes: Buffer.from(text), finalUrl: "https://api.bilibili.com/x/v2/reply", contentType: "application/json" });
    vi.mocked(safeFetch).mockResolvedValueOnce(response(rejected)).mockResolvedValueOnce(response(partial));
    const result = await watch(req(video.id + "/watch?kind=comments&sort=hot"));
    expect(result.status).toBe(200); expect(await result.json()).toMatchObject({ hasMore: false, nextCursor: null, notice: "当前仅显示部分热门评论，可在 B站查看完整讨论。" });
    expect(safeFetch).toHaveBeenCalledTimes(2);
  });
  it("keeps watch data private and follows the upstream comment cursor", async () => {
    const video = await item();
    await db.contentItem.update({ where: { id: video.id }, data: { externalId: "BV1Nyp96pEGD" } });
    expect((await watch(req(video.id + "/watch?kind=comments", ""))).status).toBe(401);
    expect((await watch(req(video.id + "/watch?kind=comments", otherCookie))).status).toBe(404);
    expect((await watch(req(video.id + "/watch?kind=comments&cursor=%3F%21"))).status).toBe(400);
    expect(safeFetch).not.toHaveBeenCalled();
    const text = JSON.stringify({ code: 0, data: { cursor: { all_count: 111, next: 72, is_end: false }, replies: [{ rpid_str: "123", ctime: 1791808530, like: 1, member: { uname: "Viewer" }, content: { message: "Actual reply" } }] } });
    vi.mocked(safeFetch).mockResolvedValue({ text, bytes: Buffer.from(text), finalUrl: "https://api.bilibili.com/x/v2/reply/main", contentType: "application/json" });
    const first = await watch(req(video.id + "/watch?kind=comments&sort=latest"));
    expect(first.status).toBe(200); expect(await first.json()).toMatchObject({ nextCursor: "72", hasMore: true, total: 111 });
    const next = await watch(req(video.id + "/watch?kind=comments&sort=latest&cursor=72"));
    expect(await next.json()).toMatchObject({ nextCursor: null, hasMore: false });
    expect(new URL(vi.mocked(safeFetch).mock.calls[1][0]).searchParams.get("pagination_str")).toBe('{"offset":"72"}');
    expect(vi.mocked(safeFetch).mock.calls[0][1]?.headers).not.toHaveProperty("Cookie");
  });
  it("plays granted related videos privately without inserting library items", async () => {
    const count = await db.contentItem.count({ where: { ownerId: owner } });
    const video = grantVideoPreview(owner, parseRelated([{ bvid: "BV1Nyp96pEGD", title: "Related", owner: { name: "Creator" } }])[0]);
    expect((await playback(req("preview-BV1234567890/playback"))).status).toBe(404);
    const response = await playback(req(video.id + "/playback")); expect(response.status).toBe(200);
    const data = await response.json();
    expect((await stream(req(data.src.replace("/api/videos/", ""), otherCookie))).status).toBe(404);
    expect((await stream(req(data.src.replace("/api/videos/", "")))).status).toBe(206);
    expect(await db.contentItem.count({ where: { ownerId: owner } })).toBe(count);
  });
  it("caches source resolution and returns only same-origin media addresses", async () => {
    const video = await item();
    const a = await (await playback(req(video.id + "/playback"))).json();
    const b = await (await playback(req(video.id + "/playback"))).json();
    expect(a).toMatchObject({ label: "720P", quality: "64", width: 1920 });
    expect(a.src).toBe(b.src);
    expect(a.src).toMatch(/^\/api\/videos\/.+\/stream\?token=/);
    expect(JSON.stringify(a)).not.toContain("bilivideo.com");
    expect(readBiliPlayback).toHaveBeenCalledTimes(1);
    const response = await stream(req(a.src.replace("/api/videos/", ""), cookie, { range: "bytes=10-15" }));
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("sample");
    expect(streamMedia).toHaveBeenCalledWith(expect.any(Array), "bilibili", "bytes=10-15", expect.any(AbortSignal));
  });
  it("isolates source lookup and media tokens by owner", async () => {
    const video = await item();
    expect((await playback(req(video.id + "/playback", ""))).status).toBe(401);
    expect((await playback(req(video.id + "/playback", otherCookie))).status).toBe(404);
    const data = await (await playback(req(video.id + "/playback"))).json();
    expect((await stream(req(data.src.replace("/api/videos/", ""), otherCookie))).status).toBe(404);
    expect((await stream(req(video.id + "/stream?token=" + crypto.randomUUID()))).status).toBe(404);
    expect(streamMedia).not.toHaveBeenCalled();
  });
  it("invalidates access after deletion and refreshes expired playback addresses", async () => {
    const video = await item();
    const first = await (await playback(req(video.id + "/playback"))).json();
    const renewed = await (await playback(req(video.id + "/playback?fresh=1"))).json();
    expect(renewed.src).not.toBe(first.src);
    expect(readBiliPlayback).toHaveBeenCalledTimes(2);
    await db.contentItem.update({ where: { id: video.id }, data: { deletedAt: new Date() } });
    expect((await stream(req(renewed.src.replace("/api/videos/", "")))).status).toBe(404);
    expect(streamMedia).not.toHaveBeenCalled();
  });
  it("keeps long videos seekable beyond the former eight-minute limit and honors CDN expiry", async () => {
    const video = await item();
    const deadline = Math.floor(Date.now() / 1000) + 7200;
    vi.mocked(readBiliPlayback).mockResolvedValue({ urls: ["https://upos-sz-mirrorcosov.bilivideo.com/long.mp4?deadline=" + deadline], quality: "64", label: "720P", width: 1280, height: 720, duration: 5400, qualities: [{ id: "64", label: "720P" }] });
    const data = await (await playback(req(video.id + "/playback"))).json();
    expect(data.expiresAt - Date.now()).toBeGreaterThan(5400000);
    expect(data.expiresAt).toBeLessThanOrEqual(deadline * 1000);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60000);
    try { expect((await stream(req(data.src.replace("/api/videos/", "")))).status).toBe(206); }
    finally { vi.mocked(Date.now).mockRestore(); }
  });
  it("keeps the high-quality option after a user switches down, and best still resolves the high-quality cache", async () => {
    const video = await item();
    const best = await (await playback(req(video.id + "/playback"))).json();
    vi.mocked(readBiliPlayback).mockResolvedValue({ urls: ["https://upos-sz-mirrorcosov.bilivideo.com/low.mp4"], quality: "16", label: "360P", width: 1920, height: 1080, duration: 60, qualities: [{ id: "16", label: "360P" }] });
    const low = await (await playback(req(video.id + "/playback?quality=16"))).json();
    expect(low.quality).toBe("16");
    expect(low.qualities).toEqual(best.qualities);
    expect((await (await playback(req(video.id + "/playback"))).json()).quality).toBe("64");
  });
  it("keeps DASH manifests and their audio/video media tracks private", async () => {
    const video = await item();
    const track = { id: "v80", urls: ["https://upos-sz-mirrorcosov.bilivideo.com/video.m4s"], bandwidth: 2000000, codecs: "avc1.640028", width: 1920, height: 1080, initialization: "0-1000", indexRange: "1001-2000" };
    vi.mocked(readBiliPlayback).mockResolvedValue({ type: "dash", urls: [], quality: "80", label: "1080P", width: 1920, height: 1080, duration: 60, qualities: [{ id: "80", label: "1080P" }], dash: { video: [track], audio: [{ ...track, id: "a30280", codecs: "mp4a.40.2" }] } });
    const data = await (await playback(req(video.id + "/playback"))).json();
    expect(data.type).toBe("dash");
    expect(data.src).toContain("/manifest?");
    const path = data.src.replace("/api/videos/", "");
    expect((await manifest(req(path, otherCookie))).status).toBe(404);
    const response = await manifest(req(path));
    expect(response.headers.get("content-type")).toBe("application/dash+xml");
    expect(await response.text()).toContain("track=v80");
    const streamPath = path.replace("/manifest?", "/stream?") + "&track=a30280";
    expect((await stream(req(streamPath, cookie, { range: "bytes=0-1000" }))).status).toBe(206);
    expect(streamMedia).toHaveBeenCalledWith(track.urls, "bilibili", "bytes=0-1000", expect.any(AbortSignal));
  });
});
