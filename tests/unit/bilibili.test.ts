import { describe, expect, it } from "vitest";
import {
  biliImage,
  parseBilibiliPage,
  parseBilibiliUid,
  signedAppQuery,
} from "@/server/adapters/bilibili";
const video = {
  goto: "av",
  param: "123",
  bvid: "BV1Nyp96pEGD",
  title: "真实格式",
  ctime: 1791801000,
  duration: 964,
  cover: "http://i0.hdslb.com/bfs/archive/cover.jpg",
  play: 0,
  author: "UP",
};
describe("Bilibili URL and paginated metadata", () => {
  it("normalizes homepage, upload tab and UID", () => {
    for (const url of [
      "385670211",
      "https://space.bilibili.com/385670211",
      "https://space.bilibili.com/385670211/video?spm_id_from=333.1387",
      "https://space.bilibili.com/385670211/upload/video",
    ])
      expect(parseBilibiliUid(url)).toBe("385670211");
  });
  it("rejects deceptive hosts, credentials, ports and video links", () => {
    for (const url of [
      "https://space.bilibili.com.evil.org/385670211",
      "https://evil@space.bilibili.com/385670211",
      "https://space.bilibili.com:8080/385670211",
      "http://space.bilibili.com/385670211",
      "https://www.bilibili.com/video/BV1Nyp96pEGD",
      "0",
    ])
      expect(() => parseBilibiliUid(url)).toThrow();
  });
  it("keeps short non-final pages", () => {
    const page = parseBilibiliPage({
      count: 94,
      item: [video],
      has_next: true,
    });
    expect(page).toMatchObject({ hasNext: true, nextAid: "123", total: 94 });
    expect(page.items[0]).toMatchObject({
      type: "video",
      externalId: video.bvid,
      coverUrl: "https://i0.hdslb.com/bfs/archive/cover.jpg",
      metrics: { views: 0, duration: 964, likes: null, comments: null },
    });
  });
  it("detects repeated cursors and contradictory empty pages", () => {
    expect(() =>
      parseBilibiliPage({ count: 94, item: [video], has_next: true }, "123"),
    ).toThrow(/分页/);
    expect(() =>
      parseBilibiliPage({ count: 94, item: [], has_next: true }),
    ).toThrow(/分页/);
  });
  it("only treats explicit has_next=false as end and rejects malformed entries", () => {
    expect(
      parseBilibiliPage({ count: 0, item: [], has_next: false }),
    ).toMatchObject({ hasNext: false, items: [] });
    expect(() => parseBilibiliPage({ count: 94, item: [video] })).toThrow();
    expect(() =>
      parseBilibiliPage({
        count: 94,
        item: [{ ...video, bvid: "not-a-video" }],
        has_next: false,
      }),
    ).toThrow();
  });
  it("does not invent numeric views from formatted strings", () => {
    expect(
      parseBilibiliPage({
        count: 1,
        item: [{ ...video, play: "1.2万" }],
        has_next: false,
      }).items[0].metrics.views,
    ).toBeNull();
  });
  it("only allows Bilibili CDN HTTPS images", () => {
    expect(biliImage("//i2.hdslb.com/bfs/face/x.jpg")).toBe(
      "https://i2.hdslb.com/bfs/face/x.jpg",
    );
    for (const value of [
      "https://hdslb.com.evil.org/x",
      "javascript:alert(1)",
      "https://127.0.0.1/x",
    ])
      expect(biliImage(value)).toBeNull();
  });
  it("signs the actual cursor deterministically", () => {
    const query = signedAppQuery({ vmid: "385670211", aid: "123" }, 1700000000);
    expect(query).toBe(
      signedAppQuery({ aid: "123", vmid: "385670211" }, 1700000000),
    );
    expect(query).toContain("aid=123&appkey=");
    expect(query).toMatch(/&sign=[a-f0-9]{32}$/);
    expect(query).not.toContain("pn=");
  });
});
