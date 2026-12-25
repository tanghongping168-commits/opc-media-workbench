import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, PATCH } from "@/app/api/inbox/route";
import { GET as getPreferences, PATCH as patchPreferences } from "@/app/api/inbox/preferences/route";
import { createAuth } from "@/server/auth";
import { db } from "@/server/db";

const origin = "http://127.0.0.1:3000";
let ownerId: string, cookie: string, anotherOwnerId: string;

beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required");
  const signUp = (name: string) => createAuth(true).api.signUpEmail({
    body: { email: `${name}@example.test`, name, password: "inbox-test-credential-only-123" },
    asResponse: true,
  });
  const owner = await signUp("inbox-owner");
  ownerId = (await owner.json()).user.id;
  cookie = owner.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  anotherOwnerId = (await (await signUp("inbox-another-owner")).json()).user.id;
});

afterAll(async () => db.$disconnect());

function request(path: string, body?: object) {
  return new Request(`${origin}/api/inbox${path}`, {
    method: body ? "PATCH" : "GET",
    headers: { origin, cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe("unified inbox", () => {
  it("combines three content types, keeps rules reversible and reloads saved filters", async () => {
    const source = await db.source.create({ data: { ownerId, name: "测试订阅", url: "https://inbox.example.test/feed", capabilities: {} } });
    const [article, video, post] = await Promise.all([
      db.contentItem.create({ data: {
        ownerId, title: "推广企100X", type: "article",
        canonicalUrl: "https://inbox.example.test/article", originalUrl: "https://inbox.example.test/article",
        publishedAt: new Date(), state: { create: { ownerId, later: true } },
        sources: { create: { sourceId: source.id } },
      } }),
      db.contentItem.create({ data: {
        ownerId, title: "优先作者的视频", type: "video", platform: "bilibili", author: "指定作者",
        canonicalUrl: "https://inbox.example.test/video", originalUrl: "https://inbox.example.test/video",
        publishedAt: new Date(Date.now() - 86_400_000), state: { create: { ownerId, later: true } },
      } }),
      db.contentItem.create({ data: {
        ownerId, title: "推广_100%", type: "post", platform: "weibo",
        canonicalUrl: "https://inbox.example.test/post", originalUrl: "https://inbox.example.test/post",
        publishedAt: new Date(), state: { create: { ownerId, later: true } },
      } }),
    ]);
    for (const rule of [{ kind: "foldTitle", text: "推广_100%" }, { kind: "pinAuthor", text: "指定作者" }]) {
      expect((await patchPreferences(request("/preferences", { action: "addRule", rule }))).status).toBe(200);
    }
    const page = await (await GET(request(""))).json();
    expect(page.items.map((item: { id: string }) => item.id)).toEqual([video.id, article.id]);
    expect(page.items[0].pinned).toBe(true);
    expect(page.foldedCount).toBe(1);
    const unfolded = await (await GET(request("?showFolded=1"))).json();
    expect(unfolded.items.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([article.id, video.id, post.id]));
    expect(unfolded.total).toBe(3);

    const filter = { queue: "later", type: "article", sourceId: source.id };
    expect((await patchPreferences(request("/preferences", { action: "saveFilter", name: "文章来源", filter }))).status).toBe(200);
    const settings = await (await getPreferences(request("/preferences"))).json();
    expect(settings.filters).toEqual([expect.objectContaining({ name: "文章来源", filter })]);
    const filtered = await (await GET(request(`?type=article&sourceId=${source.id}`))).json();
    expect(filtered.items.map((item: { id: string }) => item.id)).toEqual([article.id]);
  });

  it("updates stored states atomically when batching new and existing rows", async () => {
    const createItem = (forOwner: string, path: string) => db.contentItem.create({ data: {
      ownerId: forOwner, title: path, canonicalUrl: `https://inbox.example.test/${path}`,
      originalUrl: `https://inbox.example.test/${path}`, publishedAt: new Date(),
    } });
    const [item, foreign] = await Promise.all([createItem(ownerId, "batch-owned"), createItem(anotherOwnerId, "batch-foreign")]);
    expect((await PATCH(request("", { ids: [item.id, foreign.id], action: "read" }))).status).toBe(404);
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toBeNull();
    expect((await PATCH(request("", { ids: [item.id], action: "addLater" }))).status).toBe(200);
    expect((await PATCH(request("", { ids: [item.id], action: "read" }))).status).toBe(200);
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toMatchObject({ ownerId, readState: "read", later: true });
    expect((await PATCH(request("", { ids: [item.id], action: "removeLater" }))).status).toBe(200);
    expect(await db.itemState.findUnique({ where: { itemId: item.id } })).toMatchObject({ readState: "read", later: false });
    expect(await db.itemState.findUnique({ where: { itemId: foreign.id } })).toBeNull();
  });
});
