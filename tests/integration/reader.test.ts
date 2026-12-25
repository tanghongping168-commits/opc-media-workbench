import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { GET, POST, PATCH } from "@/app/api/[...path]/route";
import { GET as articles } from "@/app/api/articles/route";
import { GET as transcript } from "@/app/api/videos/[id]/transcript/route";
import { readFeed } from "@/server/adapters/rss";
import { syncSource } from "@/server/collection-worker";
import { assertLease, retireRemovedJobs } from "@/server/jobs";
import { contentHref } from "@/lib/content-navigation";
vi.mock("@/server/adapters/rss", () => ({ readFeed: vi.fn() }));
let owner: string, cookie: string, otherCookie: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  for (const other of [false, true]) {
    const result = await createAuth(true).api.signUpEmail({
      body: {
        email: (other ? "reader-other" : "reader-owner") + "@example.test",
        password: "reader-isolated-password-123",
        name: "Reader",
      },
      asResponse: true,
    });
    const token = result.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    if (other) otherCookie = token;
    else {
      owner = (await result.json()).user.id;
      cookie = token;
    }
  }
});
afterAll(async () => db.$disconnect());
function request(path: string, method = "GET", body?: object, token?: string) {
  return new Request("http://127.0.0.1:3000/api/" + path, {
    method,
    headers: {
      cookie: token ?? cookie,
      origin: "http://127.0.0.1:3000",
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
describe("reader-only product boundaries", () => {
  it("returns exact paragraph, transcript timestamp and post destinations from search", async () => {
    const query = "阅读定位 50%_off";
    const items = await db.contentItem.createManyAndReturn({
      data: [
        { ownerId: owner, type: "article", platform: "rss", title: "文章甲", canonicalUrl: "https://example.test/located-article", originalUrl: "https://example.test/located-article", tags: [] },
        { ownerId: owner, type: "video", platform: "douyin", externalId: "11112345", title: "视频乙", canonicalUrl: "https://www.douyin.com/video/11112345", originalUrl: "https://www.douyin.com/video/11112345", tags: [] },
        { ownerId: owner, type: "post", platform: "weibo", externalId: "987654321", title: "贴文丙", description: "贴文提到了 " + query, canonicalUrl: "https://weibo.com/7/987654321", originalUrl: "https://weibo.com/7/987654321", tags: [],
          metrics: { post: { postId: "987654321", url: "https://weibo.com/7/987654321", author: "测试作者", handle: "7", avatarUrl: null, text: "贴文提到了 " + query, publishedAt: null, media: [], kind: "original", pinned: false, quote: null } } },
      ],
    });
    try {
      const article = items.find(item => item.type === "article")!;
      const video = items.find(item => item.type === "video")!;
      const post = items.find(item => item.type === "post")!;
      const version = await db.contentVersion.create({ data: {
        ownerId: owner, itemId: article.id, textHash: "search-article", text: "文章说到 " + query,
        blocks: [{ id: "p9", text: "文章说到 " + query }], provenance: {},
        fetchedAt: new Date(0),
      } });
      await db.contentVersion.create({ data: {
        ownerId: owner, itemId: article.id, textHash: "search-latest", text: "更新过的文章内容",
        blocks: [{ id: "p1", text: "更新过的文章内容" }], provenance: {},
      } });
      const locatedTranscript = await db.contentVersion.create({ data: {
        ownerId: owner, itemId: video.id, textHash: "search-transcript", scope: "video_transcript", text: "口播提到了 " + query,
        blocks: [{ start: 42.5, end: 48, text: "口播提到了 " + query }], provenance: {}, fetchedAt: new Date(0),
      } });
      await db.contentVersion.create({ data: {
        ownerId: owner, itemId: video.id, textHash: "search-transcript-latest", scope: "video_transcript", text: "修订后的口播",
        blocks: [{ start: 12, end: 16, text: "修订后的口播" }], provenance: {},
      } });
      const term = "search?q=" + encodeURIComponent(query);
      const result = await (await GET(request(term))).json();
      expect(result.items).toHaveLength(3);
      expect(result.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: article.id, href: contentHref(article.id, { version: version.id, paragraph: "p9" }), match: expect.objectContaining({ text: query }) }),
        expect.objectContaining({ id: video.id, href: contentHref(video.id, { version: locatedTranscript.id, seconds: 42.5 }), preview: "逐字稿 00:00:42", platformLabel: "抖音 视频" }),
        expect.objectContaining({ id: post.id, href: contentHref(post.id), platformLabel: "微博 贴文" }),
      ]));
      const detail = await (await GET(request("items/" + post.id))).json();
      expect(detail.post).toMatchObject({ id: post.id, platform: "weibo", text: "贴文提到了 " + query });
      const versionUrl = "videos/" + video.id + "/transcript?version=" + locatedTranscript.id;
      const found = await (await transcript(request(versionUrl))).json();
      expect(found.transcript).toMatchObject({ id: locatedTranscript.id, segments: [{ start: 42.5 }] });
      expect((await transcript(request(versionUrl, "GET", undefined, otherCookie))).status).toBe(404);
      const foreign = await (await GET(request(term, "GET", undefined, otherCookie))).json();
      expect(foreign).toEqual({ items: [] });
    } finally {
      await db.contentItem.deleteMany({ where: { id: { in: items.map(item => item.id) } } });
    }
  });
  it("removes former feature APIs rather than only hiding navigation", async () => {
    for (const name of [
      "dashboard",
      "notes",
      "journal",
      "tasks",
      "goals",
      "cards",
      "reviews",
      "weekly",
      "focus",
      "practice",
      "research",
      "habits",
      "trials",
      "briefings",
      "providers",
      "analyses",
      "rules",
      "learning",
      "resurfacing",
      "notifications",
    ]) {
      expect((await GET(request(name))).status, name).toBe(404);
      expect((await POST(request(name, "POST", {}))).status, name).toBe(404);
    }
  });
  it("returns reading preferences without retired configuration fields", async () => {
    const updated = await PATCH(
      request("preferences", "PATCH", { readerWidth: 650 }),
    );
    expect(updated.status).toBe(200);
    const data = await updated.json();
    expect(data.readerWidth).toBe(650);
    expect(Object.keys(data).sort()).toEqual([
      "density",
      "motion",
      "readerWidth",
      "sidebarOpen",
      "theme",
    ]);
    expect(
      (await PATCH(request("preferences", "PATCH", { dailyReviews: 100 })))
        .status,
    ).toBe(400);
  });
  it("stops removed queued/running jobs and rejects their former lease", async () => {
    const jobs = await db.jobRun.createManyAndReturn({
      data: [
        {
          ownerId: owner,
          type: "ai.generate",
          payload: {},
          operationKey: crypto.randomUUID(),
          inputHash: crypto.randomUUID(),
          status: "queued",
        },
        {
          ownerId: owner,
          type: "practice.grade",
          payload: {},
          operationKey: crypto.randomUUID(),
          inputHash: crypto.randomUUID(),
          status: "running",
          fencingToken: 5,
          leaseExpiresAt: new Date(Date.now() + 90000),
        },
        {
          ownerId: owner,
          type: "source.sync",
          payload: {},
          operationKey: crypto.randomUUID(),
          inputHash: crypto.randomUUID(),
          status: "queued",
        },
      ],
    });
    await db.jobAttempt.create({
      data: { jobRunId: jobs[1].id, number: 1, fencingToken: 5 },
    });
    expect(await retireRemovedJobs()).toBeGreaterThanOrEqual(2);
    expect(
      await db.jobRun.findUnique({ where: { id: jobs[0].id } }),
    ).toMatchObject({ status: "cancelled", errorCode: "FEATURE_REMOVED" });
    expect(
      await db.jobRun.findUnique({ where: { id: jobs[1].id } }),
    ).toMatchObject({
      status: "cancelled",
      fencingToken: 6,
      leaseExpiresAt: null,
    });
    expect(
      await db.jobRun.findUnique({ where: { id: jobs[2].id } }),
    ).toMatchObject({ status: "queued" });
    await expect(
      db.$transaction((tx) => assertLease(tx, jobs[1].id, 5)),
    ).rejects.toMatchObject({ code: "JOB_CANCELLED" });
    expect(await retireRemovedJobs()).toBe(0);
  });
  it("imports all entries in an RSS page without invoking retired rule collection", async () => {
    const source = await db.source.create({
      data: {
        ownerId: owner,
        name: "文章来源",
        url: "https://reader.example.test/feed",
        capabilities: {},
      },
    });
    await db.collectionRule.create({
      data: {
        ownerId: owner,
        name: "历史规则",
        sourceIds: [source.id],
        conditions: { groups: [[]] },
      },
    });
    vi.mocked(readFeed).mockResolvedValue({
      title: "文章来源",
      finalUrl: source.url,
      items: Array.from({ length: 125 }, (_, index) => ({
        originalUrl: "https://reader.example.test/article/" + index,
        title: "文章 " + index,
        description: "公开摘要",
        platform: "reader.example.test",
        publishedAt: new Date(),
        metrics: { likes: null, views: null, comments: null },
      })),
    });
    const job = await db.jobRun.create({
      data: {
        ownerId: owner,
        type: "source.sync",
        payload: { sourceId: source.id },
        operationKey: crypto.randomUUID(),
        inputHash: crypto.randomUUID(),
        status: "running",
        fencingToken: 1,
        leaseExpiresAt: new Date(Date.now() + 90000),
      },
    });
    await syncSource(job, new AbortController().signal);
    expect(
      await db.contentItem.count({
        where: { ownerId: owner, sources: { some: { sourceId: source.id } } },
      }),
    ).toBe(125);
    expect(
      await db.jobRun.count({
        where: { ownerId: owner, type: "rule.collect" },
      }),
    ).toBe(0);
    const result = await (await articles(request("articles?page=5"))).json();
    expect(result.total).toBe(125);
    expect(result.items).toHaveLength(5);
  });
  it("scopes article reading/search/history to the owner and excludes videos", async () => {
    const first = await db.contentItem.findFirstOrThrow({
      where: { ownerId: owner, type: "article" },
    });
    await db.itemState.update({
      where: { itemId: first.id },
      data: { saved: true, readState: "read" },
    });
    const saved = await (
      await articles(request("articles?state=saved"))
    ).json();
    expect(saved.items.map((item: { id: string }) => item.id)).toContain(
      first.id,
    );
    expect(
      (
        await (
          await articles(request("articles", "GET", undefined, otherCookie))
        ).json()
      ).total,
    ).toBe(0);
    expect(
      (await GET(request("items/" + first.id, "GET", undefined, otherCookie)))
        .status,
    ).toBe(404);
    const search = await (
      await GET(request("search?q=" + encodeURIComponent(first.title)))
    ).json();
    expect(Object.keys(search)).toEqual(["items"]);
    expect(
      search.items.some((item: { id: string }) => item.id === first.id),
    ).toBe(true);
  });
});
