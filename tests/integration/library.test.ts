import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as saveLink } from "@/app/api/items/route";
import { GET as readLibrary, POST as saveLibrary } from "@/app/api/library/route";
import { DELETE as removeSource } from "@/app/api/sources/[id]/route";
import { GET as transcript } from "@/app/api/videos/[id]/transcript/route";
import { GET as videos } from "@/app/api/videos/route";
import { createAuth } from "@/server/auth";
import { db } from "@/server/db";

let ownerId: string, cookie: string, foreignCookie: string;

beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  for (const variant of ["owner", "foreign"]) {
    const auth = await createAuth(true).api.signUpEmail({ body: { email: `library-${variant}@example.test`, password: "isolated-library-only-pass", name: "Library" }, asResponse: true });
    const token = auth.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (variant === "owner") {
      ownerId = (await auth.json()).user.id;
      cookie = token;
    } else foreignCookie = token;
  }
});
afterAll(async () => db.$disconnect());

function request(path: string, method = "GET", body?: object, token = cookie) {
  return new Request("http://127.0.0.1:3000/api/" + path, {
    method, headers: { cookie: token, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe("independent reader library", () => {
  it("keeps a selected favorite and its transcript when unsubscribing", async () => {
    const source = await db.source.create({ data: { ownerId, name: "Library video source", type: "bilibili", url: "https://space.bilibili.com/44", capabilities: {} } });
    const createVideo = (externalId: string, saved: boolean) => db.contentItem.create({ data: {
      ownerId, type: "video", platform: "bilibili", externalId, title: "Independent library fixture",
      canonicalUrl: "https://www.bilibili.com/video/" + externalId, originalUrl: "https://www.bilibili.com/video/" + externalId,
      tags: [], publishedAt: new Date("2018-01-01T00:00:00Z"), state: { create: { ownerId, saved } }, sources: { create: { sourceId: source.id } },
    } });
    const kept = await createVideo("BV1keptFixture", true);
    const discarded = await createVideo("BV1dropFixture", false);
    const quote = "独立资料库测试片段";
    const version = await db.contentVersion.create({ data: { ownerId, itemId: kept.id, scope: "video_transcript", textHash: "library-video-fixture", text: quote, blocks: [{ start: 20, end: 24, text: quote }], provenance: {} } });
    const result = await removeSource(request(`sources/${source.id}`, "DELETE", { confirmed: true, keepSaved: true }));
    expect(await result.json()).toMatchObject({ keptVideos: 1, removedVideos: 1 });
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: discarded.id } })).deletedAt).not.toBeNull();
    expect((await (await videos(request("videos?state=saved"))).json()).items.map((row: { id: string }) => row.id)).not.toContain(kept.id);
    expect((await (await transcript(request(`videos/${kept.id}/transcript`))).json()).transcript.text).toBe(quote);
    expect(await (await readLibrary(request("library?q=" + encodeURIComponent(quote)))).json()).toMatchObject({ items: [{ id: kept.id }] });
    expect((await readLibrary(request("library?item=" + kept.id, "GET", undefined, foreignCookie))).status).toBe(404);
    const excerpt = { kind: "excerpt", itemId: kept.id, versionId: version.id, segmentIndex: 0, topic: "测试专题", quote };
    const stored = await (await saveLibrary(request("library", "POST", excerpt))).json();
    expect(stored.id).toBeTruthy();
    expect(await (await saveLibrary(request("library", "POST", excerpt))).json()).toEqual(stored);
    const markdown = await (await readLibrary(request("library?view=excerpts&download=markdown"))).text();
    expect(markdown).toContain("00:00:20");
    expect(markdown).toContain(kept.originalUrl);
    expect(markdown).toContain(quote);
  });

  it("deduplicates saved article links and validates article excerpts against the source paragraph", async () => {
    const first = await (await saveLink(request("items", "POST", { url: "https://example.test/library-link?utm_source=fixture", library: true }))).json();
    const second = await (await saveLink(request("items", "POST", { url: "https://example.test/library-link", library: true }))).json();
    expect(first.id).toBeTruthy();
    expect(second).toMatchObject({ id: first.id, libraryAt: first.libraryAt });
    const version = await db.contentVersion.create({ data: { ownerId, itemId: first.id, textHash: "library-article-fixture", text: "选择这段文字", blocks: [{ id: "p1", text: "选择这段文字" }], provenance: {} } });
    const base = { kind: "excerpt", itemId: first.id, versionId: version.id, topic: "文章摘录", blockId: "p1" };
    expect((await saveLibrary(request("library", "POST", { ...base, quote: "无关文字" }))).status).toBe(400);
    expect((await saveLibrary(request("library", "POST", { ...base, quote: "这段文字" }))).status).toBe(200);
    const list = await (await readLibrary(request("library?view=excerpts&topic=" + encodeURIComponent(base.topic)))).json();
    expect(list.excerpts).toMatchObject([{ blockId: "p1", quote: "这段文字", version: { id: version.id } }]);
  });
});
