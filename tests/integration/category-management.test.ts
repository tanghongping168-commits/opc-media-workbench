import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { POST as manage } from "@/app/api/video-categories/manage/route";
import { GET as categories, POST as createCategory } from "@/app/api/video-categories/route";
import { DELETE as unsubscribe, GET as preview } from "@/app/api/sources/[id]/route";
import { GET as videos } from "@/app/api/videos/route";
import { GET as workspace } from "@/app/api/[...path]/route";
import { assertLease } from "@/server/jobs";
import { ingest } from "@/server/ingest";
let owner: string, cookie: string, otherCookie: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  for (const other of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({ body: { email: (other ? "manage-other" : "manage-owner") + "@example.test", password: "isolated-management-password-123", name: "Manage" }, asResponse: true });
    const token = response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (other) otherCookie = token; else { owner = (await response.json()).user.id; cookie = token; }
  }
});
afterAll(async () => db.$disconnect());
function req(path: string, method = "GET", body?: object, token = cookie) { return new Request("http://127.0.0.1:3000/api/" + path, { method, headers: { cookie: token, origin: "http://127.0.0.1:3000", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
const action = (body: object, token = cookie) => manage(req("video-categories/manage", "POST", body, token));
const list = async () => (await (await categories(req("video-categories"))).json()) as {name:string;position:number}[];
async function creator(folder: string, type = "bilibili") { return db.source.create({ data: { ownerId: owner, folder, name: "管理测试", type, url: "https://creator.example/" + crypto.randomUUID(), capabilities: {} } }); }
async function video(sourceId: string, saved = true) { return db.contentItem.create({ data: { ownerId: owner, platform: "bilibili", type: "video", title: "取消订阅验收", originalUrl: "https://video.example/" + crypto.randomUUID(), canonicalUrl: "https://video.example/" + crypto.randomUUID(), publishedAt: new Date(), tags: [], sources: { create: { sourceId } }, state: { create: { ownerId: owner, saved, later: true, readState: "read" } } } }); }
describe("category management and unsubscribe removal", () => {
  it("renames across platforms, rejects duplicate names, and leaves RSS classifications alone", async () => {
    const bili = await creator("命名前"), douyin = await creator("命名前", "douyin"), rss = await creator("命名前", "rss");
    expect((await action({ action: "rename", name: "命名前", newName: "命名后" })).status).toBe(200);
    for (const id of [bili.id, douyin.id]) expect((await db.source.findUniqueOrThrow({ where: { id } })).folder).toBe("命名后");
    expect((await db.source.findUniqueOrThrow({ where: { id: rss.id } })).folder).toBe("命名前");
    await createCategory(req("video-categories", "POST", { name: "已存在" }));
    expect((await action({ action: "rename", name: "命名后", newName: "已存在" })).status).toBe(409);
    expect((await action({ action: "rename", name: "未分类", newName: "自定义" })).status).toBe(400);
  });
  it("merges and deletes categories without unsubscribing or changing saved videos", async () => {
    const s = await creator("合并源"), item = await video(s.id);
    await createCategory(req("video-categories", "POST", { name: "合并目标" }));
    expect((await action({ action: "merge", name: "合并源", target: "合并目标", confirmed: true })).status).toBe(200);
    expect((await list()).some(category => category.name === "合并源")).toBe(false);
    expect((await db.source.findUniqueOrThrow({ where: { id: s.id } })).folder).toBe("合并目标");
    expect((await action({ action: "delete", name: "合并目标", confirmed: true })).status).toBe(200);
    expect((await db.source.findUniqueOrThrow({ where: { id: s.id } })).folder).toBe("未分类");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).deletedAt).toBeNull();
    expect((await db.itemState.findUniqueOrThrow({ where: { itemId: item.id } })).saved).toBe(true);
  });
  it("persists complete category order and rejects stale or incomplete reorder requests", async () => {
    const names = (await list()).filter(category => category.name !== "未分类").map(category => category.name).reverse();
    expect((await action({ action: "reorder", names })).status).toBe(200);
    expect((await list()).filter(category => category.name !== "未分类").map(category => category.name)).toEqual(names);
    expect((await action({ action: "reorder", names: names.slice(1) })).status).toBe(409);
  });
  it("moves multiple creators atomically and rejects foreign creators or vanished targets", async () => {
    const a = await creator("批量原"), b = await creator("批量原", "douyin");
    await createCategory(req("video-categories", "POST", { name: "批量目标" }));
    expect((await action({ action: "moveCreators", sourceIds: [a.id, b.id], target: "批量目标", confirmed: true }, otherCookie)).status).toBe(409);
    expect((await action({ action: "moveCreators", sourceIds: [a.id, "missing"], target: "批量目标", confirmed: true })).status).toBe(404);
    expect((await db.source.findUniqueOrThrow({ where: { id: a.id } })).folder).toBe("批量原");
    expect((await action({ action: "moveCreators", sourceIds: [a.id, b.id], target: "批量目标", confirmed: true })).status).toBe(200);
    expect(await db.source.count({ where: { id: { in: [a.id, b.id] }, folder: "批量目标" } })).toBe(2);
  });
  it("requires unsubscribe confirmation and hides all exclusive videos including favorites", async () => {
    const s = await creator("删除视频"), item = await video(s.id);
    const run = await db.jobRun.create({ data: { ownerId: owner, type: "source.sync", payload: { sourceId: s.id }, operationKey: crypto.randomUUID(), inputHash: crypto.randomUUID(), status: "running", fencingToken: 3, leaseExpiresAt: new Date(Date.now() + 90000) } });
    expect((await (await preview(req("sources/" + s.id))).json()).savedVideos).toBe(1);
    expect((await unsubscribe(req("sources/" + s.id, "DELETE"))).status).toBe(400);
    expect((await unsubscribe(req("sources/" + s.id, "DELETE", { confirmed: true }, otherCookie))).status).toBe(404);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).deletedAt).toBeNull();
    expect((await unsubscribe(req("sources/" + s.id, "DELETE", { confirmed: true }))).status).toBe(200);
    expect((await workspace(req("items/" + item.id))).status).toBe(404);
    expect((await (await videos(req("videos?state=saved&q=" + encodeURIComponent(item.title)))).json()).items.map((item: {id:string}) => item.id)).not.toContain(item.id);
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toMatchObject({ saved: false, later: false, readState: "unread" });
    await expect(db.$transaction(tx => assertLease(tx, run.id, 3))).rejects.toMatchObject({ code: "JOB_CANCELLED" });
  });
  it("keeps a shared video supplied by another subscribed creator and preserves RSS articles", async () => {
    const a = await creator("共享甲"), b = await creator("共享乙"), shared = await video(a.id);
    await db.itemSource.create({ data: { itemId: shared.id, sourceId: b.id } });
    expect((await (await preview(req("sources/" + a.id))).json()).sharedVideos).toBe(1);
    await unsubscribe(req("sources/" + a.id, "DELETE", { confirmed: true }));
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: shared.id } })).deletedAt).toBeNull();
    const rss = await creator("RSS 保留", "rss");
    const article = await db.contentItem.create({ data: { ownerId: owner, title: "RSS 文章保留", originalUrl: "https://rss.example/a", canonicalUrl: "https://rss.example/" + crypto.randomUUID(), tags: [], sources: { create: { sourceId: rss.id } } } });
    await unsubscribe(req("sources/" + rss.id, "DELETE"));
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: article.id } })).deletedAt).toBeNull();
  });
  it("reimports as unread and unsaved on explicit resubscription, while a deleted source cannot ingest", async () => {
    const old = await creator("重新订阅"), item = await video(old.id);
    await unsubscribe(req("sources/" + old.id, "DELETE", { confirmed: true }));
    const input = [{ originalUrl: item.canonicalUrl, title: item.title, type: "video" as const, platform: "bilibili", publishedAt: item.publishedAt, description: "", metrics: { views: null, likes: null, comments: null } }];
    await expect(db.$transaction(tx => ingest(tx, owner, old.id, input))).rejects.toMatchObject({ code: "SOURCE_NOT_ACTIVE" });
    const fresh = await creator("重新订阅");
    await db.$transaction(tx => ingest(tx, owner, fresh.id, input));
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).deletedAt).toBeNull();
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toMatchObject({ saved: false, later: false, readState: "unread" });
  });
});
