import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { GET, POST } from "@/app/api/video-categories/route";
import { PATCH, DELETE } from "@/app/api/sources/[id]/route";
import { POST as addBilibili } from "@/app/api/bilibili/subscriptions/route";
import { POST as addDouyin } from "@/app/api/douyin/subscriptions/route";
import { GET as videos } from "@/app/api/videos/route";
vi.mock("@/server/adapters/bilibili", async importOriginal => ({ ...await importOriginal<typeof import("@/server/adapters/bilibili")>(), readBilibiliProfile: vi.fn().mockResolvedValue({ name: "B站测试博主", avatarUrl: null, total: 0 }) }));
let owner: string, cookie: string, otherCookie: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  for (const other of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({ body: { email: (other ? "category-other" : "category-owner") + "@example.test", password: "isolated-category-password-123", name: "Categories" }, asResponse: true });
    const token = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (other) otherCookie = token;
    else { owner = (await response.json()).user.id; cookie = token; }
  }
});
afterAll(async () => db.$disconnect());
function request(path: string, method = "GET", body?: object, token = cookie) {
  return new Request("http://127.0.0.1:3000/api/" + path, { method, headers: { cookie: token, origin: "http://127.0.0.1:3000", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const names = async (token = cookie) => (await (await GET(request("video-categories", "GET", undefined, token))).json()).map((category: { name: string }) => category.name);
async function source(folder: string, type = "bilibili") {
  return db.source.create({ data: { ownerId: owner, name: "分类测试博主", type, url: "https://creator.example/" + crypto.randomUUID(), folder, status: "paused", capabilities: {} } });
}
describe("video creator taxonomy", () => {
  it("keeps empty custom categories, validates names, and does not mix RSS or other owners", async () => {
    await source("旧视频分组"); await source("RSS 私有分组", "rss");
    const created = await (await POST(request("video-categories", "POST", { name: "  认知  " }))).json();
    const duplicate = await (await POST(request("video-categories", "POST", { name: "认知" }))).json();
    expect(created.id).toBe(duplicate.id);
    expect(await names()).toEqual(expect.arrayContaining(["未分类", "旧视频分组", "认知"]));
    expect(await names()).not.toContain("RSS 私有分组");
    expect(await names(otherCookie)).not.toContain("认知");
    for (const name of ["   ", "x".repeat(81)]) expect((await POST(request("video-categories", "POST", { name }))).status).toBe(400);
    expect((await GET(request("video-categories", "GET", undefined, ""))).status).toBe(401);
  });
  it("registers selected types for both platforms and keeps the existing type on duplicate subscribe", async () => {
    const bili = await (await addBilibili(request("bilibili/subscriptions", "POST", { url: "https://space.bilibili.com/973112", folder: "AI 类" }))).json();
    const douyin = await (await addDouyin(request("douyin/subscriptions", "POST", { url: "https://www.douyin.com/user/MS4wLjABAAAA_category_test", folder: "理财类" }))).json();
    expect(bili.source).toMatchObject({ type: "bilibili", folder: "AI 类" });
    expect(douyin.source).toMatchObject({ type: "douyin", folder: "理财类" });
    const again = await (await addBilibili(request("bilibili/subscriptions", "POST", { url: "973112", folder: "不应覆盖原类型" }))).json();
    expect(again.source.folder).toBe("AI 类");
    expect(await names()).toEqual(expect.arrayContaining(["AI 类", "理财类"]));
    expect(await names()).not.toContain("不应覆盖原类型");
  });
  it("moves a creator and all their video filtering without modifying platform or saved state", async () => {
    const s = await source("移动前");
    const item = await db.contentItem.create({ data: { ownerId: owner, title: "分类移动验收", canonicalUrl: "https://video.example/" + crypto.randomUUID(), originalUrl: "https://video.example/watch", platform: "bilibili", type: "video", tags: [], publishedAt: new Date(), sources: { create: { sourceId: s.id } }, state: { create: { ownerId: owner, saved: true, later: true, readState: "read" } } } });
    expect((await PATCH(request("sources/" + s.id, "PATCH", { folder: "移动后", expectedFolder: "移动前", type: "douyin" }))).status).toBe(200);
    expect(await db.source.findUnique({ where: { id: s.id } })).toMatchObject({ type: "bilibili", folder: "移动后" });
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toMatchObject({ saved: true, later: true, readState: "read" });
    const count = async (folder: string, platform: string) => (await (await videos(request("videos?folder=" + encodeURIComponent(folder) + "&platform=" + platform))).json()).total;
    expect(await count("移动后", "all")).toBe(1); expect(await count("移动后", "bilibili")).toBe(1);
    expect(await count("移动后", "douyin")).toBe(0); expect(await count("移动前", "all")).toBe(0);
  });
  it("rejects stale drag confirmations and serializes concurrent moves", async () => {
    const s = await source("并发原类型");
    const responses = await Promise.all(["并发目标甲", "并发目标乙"].map(folder => PATCH(request("sources/" + s.id, "PATCH", { folder, expectedFolder: s.folder }))));
    expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    const current = await db.source.findUniqueOrThrow({ where: { id: s.id } });
    expect(["并发目标甲", "并发目标乙"]).toContain(current.folder);
    const stale = await PATCH(request("sources/" + s.id, "PATCH", { folder: "过期目标", expectedFolder: s.folder }));
    expect(stale.status).toBe(409); expect((await stale.json()).error.code).toBe("CATEGORY_CHANGED");
    expect(await names()).not.toContain("过期目标");
  });
  it("prevents another owner from moving a creator or creating categories through that move", async () => {
    const s = await source("拥有者类型");
    expect((await PATCH(request("sources/" + s.id, "PATCH", { folder: "非法移动", expectedFolder: s.folder }, otherCookie))).status).toBe(404);
    expect((await db.source.findUniqueOrThrow({ where: { id: s.id } })).folder).toBe(s.folder);
    expect(await names(otherCookie)).not.toContain("非法移动");
  });
  it("retains the category but removes its last creator's videos after confirmed unsubscribe", async () => {
    const s = await source("待保留类型");
    await PATCH(request("sources/" + s.id, "PATCH", { folder: "空类型也保留" }));
    const item = await db.contentItem.create({ data: { ownerId: owner, title: "取消订阅后保留", canonicalUrl: "https://video.example/" + crypto.randomUUID(), originalUrl: "https://video.example/watch", type: "video", tags: [], sources: { create: { sourceId: s.id } } } });
    expect((await DELETE(request("sources/" + s.id, "DELETE", {confirmed:true}))).status).toBe(200);
    expect(await names()).toContain("空类型也保留");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).deletedAt).not.toBeNull();
  });
});
