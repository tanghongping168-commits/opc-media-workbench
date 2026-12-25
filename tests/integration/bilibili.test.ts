import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import {
  readBilibiliPage,
  readBilibiliProfile,
} from "@/server/adapters/bilibili";
import { biliCursor } from "@/contracts/bilibili";
import { syncBilibili } from "@/server/bilibili-worker";
import { POST as add } from "@/app/api/bilibili/subscriptions/route";
import { GET as videos } from "@/app/api/videos/route";
import { PATCH as patchSource } from "@/app/api/sources/[id]/route";
import { PATCH as patchState } from "@/app/api/items/[id]/state/route";
import { DomainError } from "@/server/errors";
import type { NormalizedItem } from "@/contracts/sources";
vi.mock("@/server/adapters/bilibili", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/adapters/bilibili")>()),
  readBilibiliPage: vi.fn(),
  readBilibiliProfile: vi.fn(),
}));
let owner: string, cookie: string, otherCookie: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE)
    throw new Error("Isolated database required.");
  for (const other of [false, true]) {
    const response = await createAuth(true).api.signUpEmail({
      body: {
        email: (other ? "bili-other" : "bili-owner") + "@example.test",
        password: "isolated-bilibili-password-123",
        name: "Bili test",
      },
      asResponse: true,
    });
    const cookies = response.headers
      .getSetCookie()
      .map((v) => v.split(";")[0])
      .join("; ");
    if (other) otherCookie = cookies;
    else {
      owner = (await response.json()).user.id;
      cookie = cookies;
    }
  }
});
beforeEach(() => {
  vi.mocked(readBilibiliPage).mockReset();
  vi.mocked(readBilibiliProfile).mockResolvedValue({
    name: "测试 UP",
    total: 101,
    avatarUrl: null,
  });
});
afterAll(async () => {
  await db.$disconnect();
});
const req = (path: string, method = "GET", body?: object, identity?: string) =>
  new Request("http://127.0.0.1:3000/api/" + path, {
    method,
    headers: {
      cookie: identity ?? cookie,
      origin: "http://127.0.0.1:3000",
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
function item(index: number): NormalizedItem {
  return {
    platform: "bilibili",
    type: "video",
    externalId: "BV" + String(index).padStart(10, "0"),
    originalUrl:
      "https://www.bilibili.com/video/BV" + String(index).padStart(10, "0"),
    title: "投稿 " + index,
    description: "",
    publishedAt: new Date(Date.now() - 86400000 + index * 1000),
    metrics: { views: index, comments: null, likes: null, duration: 60 },
  };
}
async function source() {
  return db.source.create({
    data: {
      ownerId: owner,
      name: "游标测试",
      url:
        "https://space.bilibili.com/" +
        (1000000 + Math.floor(Math.random() * 1000000)),
      type: "bilibili",
      capabilities: {},
      cursor: biliCursor.parse({ uid: "385670211" }),
    },
  });
}
async function job(sourceId: string) {
  return db.jobRun.create({
    data: {
      ownerId: owner,
      type: "source.sync",
      payload: { sourceId },
      operationKey: crypto.randomUUID(),
      inputHash: crypto.randomUUID(),
      status: "running",
      fencingToken: 1,
      leaseExpiresAt: new Date(Date.now() + 90000),
    },
  });
}
describe("Bilibili complete import and private browsing", () => {
  it("adds once from homepage and equivalent UID, then enqueues in the same transaction", async () => {
    const first = await add(
      req("bilibili/subscriptions", "POST", {
        url: "https://space.bilibili.com/385670211/video",
        folder: "学习",
      }),
    );
    expect(first.status).toBe(200);
    const a = await first.json();
    const b = await (
      await add(req("bilibili/subscriptions", "POST", { url: "385670211" }))
    ).json();
    expect(b.source.id).toBe(a.source.id);
    expect(b.jobRunId).toBe(a.jobRunId);
    expect(a.source).toMatchObject({
      type: "bilibili",
      name: "测试 UP",
      folder: "学习",
    });
    expect(await db.jobOutbox.count({ where: { jobRunId: a.jobRunId } })).toBe(
      1,
    );
    expect(
      (
        await add(
          req("bilibili/subscriptions", "POST", {
            url: "https://evil.org/385670211",
          }),
        )
      ).status,
    ).toBe(400);
  });
  it("imports over 100 videos, follows short pages and preserves saved/read state on refresh", async () => {
    const s = await source();
    for (let page = 0; page < 6; page++) {
      const start = page * 20,
        length = page === 5 ? 1 : 20;
      vi.mocked(readBilibiliPage).mockResolvedValue({
        items: Array.from({ length }, (_, i) => item(start + i)),
        total: 101,
        hasNext: page < 5,
        nextAid: String(start + length),
      });
      // Consume the actual continuation record; do not leave duplicate active jobs.
      let run = await db.jobRun.findFirst({
        where: {
          ownerId: owner,
          status: "queued",
          payload: { path: ["sourceId"], equals: s.id },
        },
      });
      run = run
        ? await db.jobRun.update({
            where: { id: run.id },
            data: {
              status: "running",
              fencingToken: 1,
              leaseExpiresAt: new Date(Date.now() + 90000),
            },
          })
        : await job(s.id);
      await syncBilibili(run, new AbortController().signal);
    }
    expect(
      biliCursor.parse(
        (await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor,
      ),
    ).toMatchObject({
      imported: 101,
      total: 101,
      afterAid: null,
      historyComplete: true,
    });
    const first = await db.contentItem.findFirstOrThrow({
      where: { ownerId: owner, externalId: item(100).externalId },
    });
    await patchState(
      req("items/" + first.id + "/state", "PATCH", {
        saved: true,
        readState: "read",
      }),
    );
    vi.mocked(readBilibiliPage).mockResolvedValue({
      items: [item(100)],
      total: 101,
      hasNext: true,
      nextAid: "100",
    });
    await syncBilibili(await job(s.id), new AbortController().signal);
    expect(
      await db.contentItem.count({
        where: { ownerId: owner, sources: { some: { sourceId: s.id } } },
      }),
    ).toBe(101);
    expect(
      await db.itemState.findUnique({ where: { itemId: first.id } }),
    ).toMatchObject({ saved: true, readState: "read" });
    const result = await (
      await videos(req("videos?sourceId=" + s.id + "&page=3"))
    ).json();
    expect(result).toMatchObject({ total: 101, pages: 3 });
    expect(result.items).toHaveLength(29);
  });
  it("retains cursor and imported items when upstream fails, and resumes from the last committed aid", async () => {
    const s = await source();
    const first = await job(s.id);
    vi.mocked(readBilibiliPage).mockResolvedValue({
      items: [item(200)],
      total: 2,
      hasNext: true,
      nextAid: "201",
    });
    await syncBilibili(first, new AbortController().signal);
    vi.mocked(readBilibiliPage).mockRejectedValue(
      new DomainError("BILIBILI_BLOCKED", "风控"),
    );
    const second = await job(s.id);
    await expect(
      syncBilibili(second, new AbortController().signal),
    ).rejects.toThrow("风控");
    expect(
      biliCursor.parse(
        (await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor,
      ).afterAid,
    ).toBe("201");
    vi.mocked(readBilibiliPage).mockResolvedValue({
      items: [item(201)],
      total: 2,
      hasNext: false,
      nextAid: "202",
    });
    await syncBilibili(second, new AbortController().signal);
    expect(vi.mocked(readBilibiliPage).mock.calls.at(-1)?.[1]).toBe("201");
    expect(
      biliCursor.parse(
        (await db.source.findUniqueOrThrow({ where: { id: s.id } })).cursor,
      ),
    ).toMatchObject({ historyComplete: true, imported: 2 });
  });
  it("rejects paused and cancelled jobs before committing a page", async () => {
    const s = await source(),
      run = await job(s.id);
    vi.mocked(readBilibiliPage).mockImplementation(async () => {
      await db.source.update({
        where: { id: s.id },
        data: { status: "paused" },
      });
      return { items: [item(301)], total: 1, hasNext: false, nextAid: "302" };
    });
    await expect(
      syncBilibili(run, new AbortController().signal),
    ).rejects.toMatchObject({ code: "SOURCE_NOT_ACTIVE" });
    expect(
      await db.contentItem.count({
        where: { sources: { some: { sourceId: s.id } } },
      }),
    ).toBe(0);
    await db.source.update({ where: { id: s.id }, data: { status: "active" } });
    await db.jobRun.update({
      where: { id: run.id },
      data: { cancelRequestedAt: new Date() },
    });
    vi.mocked(readBilibiliPage).mockResolvedValue({
      items: [item(301)],
      total: 1,
      hasNext: false,
      nextAid: "302",
    });
    await expect(
      syncBilibili(run, new AbortController().signal),
    ).rejects.toMatchObject({ code: "JOB_CANCELLED" });
  });
  it("isolates subscriptions, video queries and mutations by owner", async () => {
    expect((await videos(req("videos", "GET", undefined, ""))).status).toBe(
      401,
    );
    const sources = await db.source.findMany({
      where: { ownerId: owner, type: "bilibili" },
    });
    expect(
      (
        await (
          await videos(
            req(
              "videos?sourceId=" + sources[0].id,
              "GET",
              undefined,
              otherCookie,
            ),
          )
        ).json()
      ).total,
    ).toBe(0);
    expect(
      (
        await patchSource(
          req(
            "sources/" + sources[0].id,
            "PATCH",
            { status: "paused" },
            otherCookie,
          ),
        )
      ).status,
    ).toBe(404);
    expect((await videos(req("videos?page=-1"))).status).toBe(400);
  });
  it("rebuilds more than 40 existing video associations after unsubscribe and resubscribe", async () => {
    const old = await source();
    const { ingest } = await import("@/server/ingest");
    await db.$transaction((tx) =>
      ingest(
        tx,
        owner,
        old.id,
        Array.from({ length: 45 }, (_, i) => item(500 + i)),
      ),
    );
    await db.source.delete({ where: { id: old.id } });
    const fresh = await source();
    for (let p = 0; p < 3; p++) {
      vi.mocked(readBilibiliPage).mockResolvedValue({
        items: Array.from({ length: p === 2 ? 5 : 20 }, (_, i) =>
          item(500 + p * 20 + i),
        ),
        total: 45,
        hasNext: p < 2,
        nextAid: String(500 + (p + 1) * 20),
      });
      await syncBilibili(await job(fresh.id), new AbortController().signal);
    }
    expect(
      biliCursor.parse(
        (await db.source.findUniqueOrThrow({ where: { id: fresh.id } })).cursor,
      ),
    ).toMatchObject({ historyComplete: true, imported: 45 });
  });
  it("upgrades an existing manual Bilibili URL without losing its saved state, and searches the visible creator name", async () => {
    const s = await source(),
      value = item(700);
    const manual = await db.contentItem.create({
      data: {
        ownerId: owner,
        title: "手动收藏",
        originalUrl: value.originalUrl,
        canonicalUrl: value.originalUrl,
        platform: "www.bilibili.com",
        tags: [],
        state: { create: { ownerId: owner, saved: true } },
      },
    });
    vi.mocked(readBilibiliPage).mockResolvedValue({
      items: [value],
      total: 1,
      hasNext: false,
      nextAid: "701",
    });
    await syncBilibili(await job(s.id), new AbortController().signal);
    expect(
      await db.contentItem.findUnique({
        where: { id: manual.id },
        include: { state: true },
      }),
    ).toMatchObject({
      platform: "bilibili",
      externalId: value.externalId,
      type: "video",
      state: { saved: true },
    });
    await patchSource(
      req("sources/" + s.id, "PATCH", { name: "博主自定义别名" }),
    );
    const results = await (
      await videos(req("videos?q=" + encodeURIComponent("博主自定义别名")))
    ).json();
    expect(results.items.map((v: { id: string }) => v.id)).toContain(manual.id);
  });
});
