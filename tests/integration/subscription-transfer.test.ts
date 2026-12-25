import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/subscriptions/transfer/route";
import { createAuth } from "@/server/auth";
import { db } from "@/server/db";
import { readXCursor } from "@/server/x-reader";
import { readYoutubeCursor } from "@/contracts/youtube";

const origin = "http://127.0.0.1:3000";
const endpoint = origin + "/api/subscriptions/transfer";
let ownerId: string;
let otherId: string;
let cookie: string;

beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required");
  const auth = createAuth(true);
  const owner = await auth.api.signUpEmail({
    body: { name: "订阅迁移", email: "transfer-owner@example.test", password: "test-transfer-owner-password-123" },
    asResponse: true,
  });
  const other = await auth.api.signUpEmail({ body: {
    name: "另一位读者", email: "transfer-other@example.test", password: "test-transfer-other-password-123",
  } });
  ownerId = (await owner.json()).user.id;
  otherId = other.user.id;
  cookie = owner.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
});
afterAll(async () => db.$disconnect());

const submit = (format: "opml" | "json", mode: "preview" | "import", entries: unknown[]) => POST(new Request(endpoint, {
  method: "POST",
  headers: { cookie, origin, "content-type": "application/json" },
  body: JSON.stringify({ format, mode, entries }),
}));
const download = (format: "opml" | "json") => GET(new Request(endpoint + "?format=" + format, { headers: { cookie } }));

describe("subscription transfer", () => {
  it("previews without writes, skips canonical duplicates, and exports the owner's RSS folders", async () => {
    const entry = { type: "rss", name: "A & B", url: "https://transfer.example.test/feed?locale=zh&sort=date", folder: "研究 / 技术", intervalMin: 360, historyDays: 90, status: "paused" };
    await db.source.create({ data: {
      ownerId: otherId, type: "rss", name: "别人的订阅", folder: "不同分类", url: entry.url, capabilities: {},
    } });
    const entries = [entry, { ...entry, url: "https://transfer.example.test/feed?sort=date&utm_source=export&locale=zh" }, { type: "rss", url: "invalid" }];
    const preview = await submit("opml", "preview", entries);
    expect(preview.status).toBe(200);
    expect((await preview.json()).rows.map((row: { state: string }) => row.state)).toEqual(["ready", "duplicate", "invalid"]);
    expect(await db.source.count({ where: { ownerId, type: "rss" } })).toBe(0);

    const imported = await submit("opml", "import", entries);
    expect(imported.status).toBe(200);
    expect((await imported.json()).rows.map((row: { state: string }) => row.state)).toEqual(["imported", "duplicate", "invalid"]);
    const retried = await submit("opml", "import", [{ ...entry, name: "重复导入时不修改" }]);
    expect((await retried.json()).rows[0].state).toBe("duplicate");
    expect(await db.source.findUnique({ where: { ownerId_url: { ownerId, url: entry.url } } })).toMatchObject(entry);

    const response = await download("opml");
    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(response.headers.get("content-disposition")).toContain(".opml");
    expect(xml).toContain('text="研究 / 技术"');
    expect(xml).toContain('text="A &amp; B"');
    expect(xml).toContain("locale=zh&amp;sort=date");
    expect(xml).toContain('opcInterval="360" opcHistory="90" opcStatus="paused"');
    expect(xml).not.toContain("别人的订阅");
  });

  it("preserves video and social settings and exports an explicit list of public fields", async () => {
    const channelId = "UCabcdefghijklmnopqrstuv";
    const entries = [
      { type: "bilibili", name: "测评", url: "https://space.bilibili.com/321654/video", folder: "测评" },
      { type: "douyin", name: "访谈", url: "https://www.douyin.com/user/fixturecreator", folder: "访谈" },
      { type: "youtube", name: "视频", url: "https://www.youtube.com/channel/" + channelId, folder: "测评", youtubeSections: ["shorts", "streams"] },
      { type: "x", name: "交换资料", url: "https://twitter.com/TransferOwner", intervalMin: 360, historyDays: 90, folder: "资料", postKinds: ["quote"], mediaKinds: ["photo"] },
      { type: "weibo", name: "微博用户", url: "https://weibo.com/u/123456", folder: "资料", status: "paused" },
    ];
    const imported = await submit("json", "import", entries);
    expect(imported.status).toBe(200);
    expect((await imported.json()).rows.map((row: { state: string }) => row.state)).toEqual(entries.map(() => "imported"));
    expect(await db.videoCategory.count({ where: { ownerId } })).toBe(3);

    const x = await db.source.findUniqueOrThrow({ where: { ownerId_url: { ownerId, url: "https://x.com/transferowner" } } });
    expect(readXCursor(x.cursor)).toMatchObject({ postKinds: ["quote"], mediaKinds: ["photo"], days: 90, interval: 360 });
    const yt = await db.source.findFirstOrThrow({ where: { ownerId, type: "youtube" } });
    expect(readYoutubeCursor(yt.cursor)).toMatchObject({ channelId, sections: ["shorts", "streams"] });

    const response = await download("json");
    expect(response.status).toBe(200);
    const doc = await response.json();
    expect(doc).toMatchObject({ version: 1 });
    expect(doc.subscriptions).toHaveLength(entries.length);
    expect(doc.subscriptions.find((item: { type: string }) => item.type === "x")).toEqual({
      ...entries[3], url: "https://x.com/transferowner", status: "active",
    });
    for (const item of doc.subscriptions) {
      expect(item).not.toHaveProperty("cursor");
      expect(item).not.toHaveProperty("ownerId");
    }
    const retry = await submit("json", "preview", doc.subscriptions);
    expect((await retry.json()).rows.every((row: { state: string }) => row.state === "duplicate")).toBe(true);
  });
});
