import { describe, expect, it, vi } from "vitest";
import { parseComments, parseDanmaku, parseRelated, videoAid } from "@/server/watch-parsers";
import { grantVideoPreview, videoPreview } from "@/server/video-preview";
function integer(n: number) { const bytes = []; do { const b = n % 128; n = Math.floor(n / 128); bytes.push(b | (n ? 128 : 0)); } while (n); return Buffer.from(bytes); }
function field(tag: number, value: number | Buffer | string) { const binary = typeof value === "string" ? Buffer.from(value) : value; return typeof binary === "number" ? Buffer.concat([integer(tag * 8), integer(binary)]) : Buffer.concat([integer(tag * 8 + 2), integer(binary.length), binary]); }
const row = { bvid: "BV1Nyp96pEGD", title: "Example", pic: "//i1.hdslb.com/test.jpg", owner: { name: "Creator", face: "https://evil.test/avatar" }, stat: { view: 100, reply: 3 }, duration: 964 };
const reply = { rpid_str: "316864950369", ctime: 1791808530, like: 2, member: { uname: "Viewer", avatar: "https://i1.hdslb.com/face.jpg" }, content: { message: "<script>literal text</script>" }, replies: [] };
describe("public watch data normalization", () => {
  it("decodes new long AV identifiers without 32 bit truncation", () => { expect(videoAid("BV1Nyp96pEGD")).toBe("117427342017510"); expect(() => videoAid("../../etc")).toThrow(); });
  it("uses canonical video URLs and allows only Bilibili CDN pictures", () => {
    const [video] = parseRelated([row, { ...row, bvid: "javascript:alert(1)" }]);
    expect(video).toMatchObject({ id: "preview-BV1Nyp96pEGD", originalUrl: "https://www.bilibili.com/video/BV1Nyp96pEGD", avatarUrl: null, replies: 3 });
    expect(video.coverUrl).toBe("https://i1.hdslb.com/test.jpg"); expect(parseRelated([row, {}])).toHaveLength(1);
  });
  it("deduplicates pinned replies, preserves plain text, and bounds nested previews", () => {
    const result = parseComments({ page: { count: 1, size: 20, num: 1 }, replies: [reply], top: { upper: reply } }, 1);
    expect(result.items).toHaveLength(1); expect(result.items[0]).toMatchObject({ pinned: true, message: reply.content.message }); expect(result.hasMore).toBe(false);
    expect(parseComments({ page: { count: 0, size: 20, num: 1 }, replies: null }, 1).items).toEqual([]);
  });
  it("reads timed protobuf comments, skips advanced scripts and unknown fields", () => {
    const dm = Buffer.concat([field(2, 12345), field(3, 1), field(5, 0xffee00), field(7, "你好"), field(12, "999999999999"), field(99, "future")]);
    const script = Buffer.concat([field(3, 8), field(7, "not executed")]);
    expect(parseDanmaku(Buffer.concat([field(1, dm), field(1, script)]))).toEqual([{ id: "999999999999", time: 12.345, mode: 1, color: 0xffee00, text: "你好" }]);
    expect(() => parseDanmaku(Buffer.from([10, 127, 1]))).toThrow(); expect(() => parseDanmaku(Buffer.from([0]))).toThrow();
  });
  it("uses the upstream comment cursor rather than treating it as a page number", () => {
    expect(parseComments({ cursor: { all_count: 111, next: 72, is_end: false }, replies: [reply] }, 1)).toMatchObject({ total: 111, nextCursor: "72", hasMore: true });
    expect(parseComments({ cursor: { all_count: 111, next: 72, is_end: false, pagination_reply: { next_offset: "CAEaADICCEk=" } }, replies: [reply] }, 1)).toMatchObject({ nextCursor: "CAEaADICCEk=" });
    expect(parseComments({ cursor: { all_count: 111, next: 0, is_end: true }, replies: [] }, 2)).toMatchObject({ nextCursor: null, hasMore: false });
  });
  it("keeps recommendation preview grants separate from other owners and expires them", () => {
    const item = grantVideoPreview("watch-owner", parseRelated([row])[0]);
    expect(videoPreview("watch-owner", item.id).externalId).toBe(row.bvid); expect(() => videoPreview("other", item.id)).toThrow();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 4 * 3600000 + 1);
    try { expect(() => videoPreview("watch-owner", item.id)).toThrow(); } finally { vi.mocked(Date.now).mockRestore(); }
  });
});
