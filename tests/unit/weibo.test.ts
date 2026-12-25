import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseWeiboPage, parseWeiboPost, readWeiboPage, weiboMediaUrl, weiboText, weiboUid } from "@/server/adapters/weibo";
import { readWeiboJson } from "@/server/weibo-session";
import { xMatches, xSelections } from "@/contracts/x";
vi.mock("@/server/weibo-session", () => ({ readWeiboJson: vi.fn() }));
const raw = (id = "123456789") => ({ idstr: id, mblogid: "ABC123", user: { idstr: "2645036510", screen_name: "测试作者" }, text: "第一行<br>第二行", created_at: new Date().toUTCString(), attitudes_count: 7, comments_count: 4, reposts_count: 2 });
beforeEach(() => { vi.mocked(readWeiboJson).mockReset(); });
describe("Weibo response normalization", () => {
  it("accepts only user profiles and expected CDN hosts", () => {
    expect(weiboUid("https://weibo.com/u/2645036510?tab=home")).toBe("2645036510");
    expect(() => weiboUid("https://weibo.com.evil.test/u/2645036510")).toThrow();
    expect(weiboMediaUrl("http://wx1.sinaimg.cn/large/a.jpg")).toBe("https://wx1.sinaimg.cn/large/a.jpg");
    expect(weiboMediaUrl("https://evil.test/video.mp4", true)).toBeNull();
    expect(weiboMediaUrl("https://weibocdn.com.evil.test/video.mp4", true)).toBeNull();
  });
  it("normalizes text safely, preserving links and emoji without executable HTML", () => {
    expect(weiboText('你好<br><img alt="[笑]" src=x><script>secret()</script><a href="javascript:alert(1)">坏链接</a><a href="https://example.com">原文</a>')).toEqual({ text: "你好\n[笑]坏链接原文", links: [{ label: "原文", url: "https://example.com/" }] });
    expect(parseWeiboPost({ ...raw(), text_raw: "1 < 2\n原始正文" })?.text).toBe("1 < 2\n原始正文");
  });
  it("preserves retweet context, original images and highest video variants", () => {
    const parsed = parseWeiboPost({ ...raw(), retweeted_status: { ...raw("987654321"), pic_ids: ["p"], pic_infos: { p: { largest: { url: "https://wx1.sinaimg.cn/large/p.jpg", width: 2000, height: 3000 } } }, page_info: { type: "video", media_info: { playback_list: [{ play_info: { url: "https://f.video.weibocdn.com/low.mp4", width: 640, height: 360, bitrate: 100 } }, { play_info: { url: "https://f.video.weibocdn.com/high.mp4", width: 1920, height: 1080, bitrate: 300 } }] } } } });
    expect(parsed).toMatchObject({ kind: "repost", stats: { likes: 7, comments: 4, reposts: 2 }, quote: { postId: "987654321" } });
    expect(parsed?.quote?.media).toHaveLength(2);
    expect(parsed?.quote?.media[1].variants[0].height).toBe(1080);
    expect(xMatches(parsed!, xSelections.parse({ postKinds: ["repost"], mediaKinds: ["video"] }))).toBe(true);
  });
  it("rejects login/error payloads instead of recording an empty successful timeline", () => {
    expect(() => parseWeiboPage({ ok: 0, msg: "请登录" })).toThrow("Cookie");
    expect(parseWeiboPage({ ok: 1, data: { list: [] } }).posts).toEqual([]);
  });
  it("keeps link cards when the platform only returns text_raw and url_struct", () => {
    const post = parseWeiboPost({ ...raw(), text: "", text_raw: "http://t.cn/example", url_struct: [{ url_title: "今天是我的生日", h5_target_url: "https://new.vip.weibo.cn/birthday/index?uid=2645036510" }, { url_title: "unsafe", long_url: "javascript:alert(1)" }], page_info: { type: "23", page_title: "今天是我的生日", page_url: "https://new.vip.weibo.cn/birthday/index?uid=2645036510", card_info: { page_info: { media_info: { stream_url: "https://pc.us.sinaimg.cn/decoration.mp4" } } } } });
    expect(post?.text).toBe("http://t.cn/example");
    expect(post?.links).toEqual([{ label: "今天是我的生日", url: "https://new.vip.weibo.cn/birthday/index?uid=2645036510" }]);
    expect(post?.media).toHaveLength(0);
  });
  it("resumes a page, expands longtext and keeps the next page pending", async () => {
    vi.mocked(readWeiboJson).mockImplementation(async (_owner, path) => path.startsWith("/statuses/longtext") ? { ok: 1, data: { longTextContent: "完整<br>长文" } } : { ok: 1, data: { list: [{ ...raw(), isLongText: true }], since_id: "next" } });
    const page = await readWeiboPage("owner", "2645036510", xSelections.parse({}), "2");
    expect(vi.mocked(readWeiboJson).mock.calls[0][1]).toContain("page=2");
    expect(page.posts[0]).toMatchObject({ text: "完整\n长文", truncated: false });
    expect(page.history).toMatchObject({ nextCursor: "3", stopReason: "batch_limit" });
  });
  it("stops at the date boundary while ignoring pinned posts", async () => {
    vi.mocked(readWeiboJson).mockResolvedValue({ ok: 1, data: { list: [{ ...raw(), created_at: "Wed, 01 Jan 2020 00:00:00 GMT" }], since_id: "next" } });
    expect((await readWeiboPage("owner", "2645036510", xSelections.parse({}), "2")).history).toMatchObject({ nextCursor: null, stopReason: "time_window" });
  });
});
