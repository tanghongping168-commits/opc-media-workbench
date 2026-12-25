import { describe, expect, it } from "vitest";
import { douyinImage, parseDouyinLink, parseDouyinPage } from "@/server/adapters/douyin";

const secUid = "MS4wLjABAAAA_test_creator";
const video = {
  aweme_id: "7643381437923921275", desc: "测试作品", create_time: 1791801000,
  author: { sec_uid: secUid, nickname: "测试博主" },
  video: { duration: 12500, cover: { url_list: ["https://p3.douyinpic.com/test.jpg"] } },
  statistics: { digg_count: 0, comment_count: 12 },
};
const page = (extra: object = {}) => ({ status_code: 0, aweme_list: [video], max_cursor: "1791801000000", has_more: 1, ...extra });
describe("Douyin links and observed page metadata", () => {
  it("normalizes homepage and shared text without tracking parameters", () => {
    expect(parseDouyinLink("来看看我的抖音主页 https://www.douyin.com/user/" + secUid + "?from=share")).toEqual({ kind: "user", secUid, url: "https://www.douyin.com/user/" + secUid });
    expect(parseDouyinLink("https://v.douyin.com/AbC_123/").kind).toBe("short");
    expect(parseDouyinLink("https://www.iesdouyin.com/share/user/" + secUid + "?from_aid=1128")).toEqual({ kind: "user", secUid, url: "https://www.douyin.com/user/" + secUid });
  });
  it("keeps a search as a search requiring creator selection", () => {
    expect(parseDouyinLink("https://www.douyin.com/search/杨竹筠?type=general")).toEqual({ kind: "search", keyword: "杨竹筠", url: "https://www.douyin.com/search/%E6%9D%A8%E7%AB%B9%E7%AD%A0?type=user" });
  });
  it("rejects deceptive hosts, credentials, ports and video links", () => {
    for (const url of ["https://douyin.com.evil.test/user/" + secUid, "https://evil@www.douyin.com/user/" + secUid, "https://www.douyin.com:8080/user/" + secUid, "http://www.douyin.com/user/" + secUid, "https://www.douyin.com/video/" + video.aweme_id]) expect(() => parseDouyinLink(url)).toThrow();
  });
  it("preserves large video IDs, zero likes and unknown view counts", () => {
    expect(parseDouyinPage(page(), secUid)).toMatchObject({ hasNext: true, nextCursor: "1791801000000", items: [{ externalId: video.aweme_id, platform: "douyin", type: "video", metrics: { likes: 0, views: null, comments: 12, duration: 12.5 } }] });
  });
  it("requires explicit pagination and never treats an access wall as zero videos", () => {
    for (const raw of [{ status_code: 0 }, page({ has_more: undefined }), page({ max_cursor: undefined }), page({ status_code: 8 }), page({ aweme_list: null })]) expect(() => parseDouyinPage(raw, secUid)).toThrow();
    expect(parseDouyinPage(page({ aweme_list: [], has_more: 0, max_cursor: 0 }), secUid)).toMatchObject({ items: [], hasNext: false });
  });
  it("rejects repeated cursors, contradictory empty pages and imprecise numeric cursors", () => {
    expect(() => parseDouyinPage(page(), secUid, "1791801000000")).toThrow(/分页/);
    expect(() => parseDouyinPage(page({ aweme_list: [] }), secUid)).toThrow(/分页/);
    expect(() => parseDouyinPage(page({ max_cursor: Number.MAX_SAFE_INTEGER + 1 }), secUid)).toThrow();
  });
  it("rejects foreign authors and malformed entries without dropping individual works", () => {
    expect(() => parseDouyinPage(page({ aweme_list: [{ ...video, author: { ...video.author, sec_uid: "other" } }] }), secUid)).toThrow();
    expect(() => parseDouyinPage(page({ aweme_list: [video, { ...video, aweme_id: 7643381437923921275 }] }), secUid)).toThrow();
  });
  it("allows only official HTTPS cover images", () => {
    expect(douyinImage("https://p3.douyinpic.com/x")).toBe("https://p3.douyinpic.com/x");
    for (const url of ["https://douyinpic.com.evil.test/x", "https://127.0.0.1/x", "javascript:alert(1)", "http://p3.douyinpic.com/x"]) expect(douyinImage(url)).toBeNull();
  });
});
