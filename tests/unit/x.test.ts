import { describe, expect, it } from "vitest";
import { applyXVideoDetails, parseXPublicPage, xHandle, xMediaUrl } from "@/server/adapters/x";
import { xKinds, xMatches, xSelections } from "@/contracts/x";

const image = '<img src="https://pbs.twimg.com/media/test?name=large" width="1200" height="800" alt="图片说明">';
const body = (id: string, text: string, media = "", handle = "example", nested = "") => `<article><a href="/${handle}"><img src="https://pbs.twimg.com/profile_images/avatar.jpg" alt="@${handle}"></a><a href="/${handle}"><strong>真实作者</strong></a><a href="/${handle}">@${handle}</a><span><a href="/${handle}/status/${id}">1h</a><script>window.__xClientTextFormatters?.run("date", "formatRelativePastTimestamp", {"timestamp":1791890231000});</script></span><div dir="auto">${text}</div>${media}${nested}</article>`;
const page = (content: string) => `<html><body><h1>真实作者</h1>${content}</body></html>`;
describe("X public page adapter", () => {
  it("canonicalizes only profile URLs and rejects paths, spoofed hosts and local URLs", () => {
    expect(xHandle("https://www.twitter.com/Example?from=test")).toBe("example");
    expect(xHandle("@Example")).toBe("example");
    for (const value of ["http://127.0.0.1/example", "https://x.com.evil.test/example", "https://x.com/example/status/123", "https://x.com/search?q=x", "https://user:pass@x.com/example"]) expect(() => xHandle(value)).toThrow();
    expect(xMediaUrl("https://pbs.twimg.com.evil.test/media/a")).toBeNull();
    expect(xMediaUrl("javascript:alert(1)")).toBeNull();
    expect(xMediaUrl("https://video.twimg.com/a.mp4", true)).toBeTruthy();
  });
  it("keeps quote media inside the quote, reads exact timestamps and deduplicates outer posts", () => {
    const quote = body("222", "引用原文", '<video poster="https://pbs.twimg.com/video_thumb/test.jpg"></video>', "another");
    const content = body("111", "外层正文<br>第二行", image, "example", quote);
    const result = parseXPublicPage(page(content + content), "example");
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0]).toMatchObject({ kind: "quote", text: "外层正文\n第二行", publishedAt: "2026-10-13T11:17:11.000Z", pinned: false, quote: { postId: "222", text: "引用原文" } });
    expect(result.posts[0].media).toHaveLength(1);
    expect(result.posts[0].quote?.media[0]).toMatchObject({ kind: "video", url: null });
    expect(xKinds(result.posts[0])).toEqual(["photo", "video"]);
    expect(result.coverage).toBe("public_page");
  });
  it("never executes source scripts or imports recommended authors as owner posts", () => {
    const result = parseXPublicPage(page(body("111", "正文<script>throw new Error('unsafe')</script>", image) + body("333", "其他人", image, "someone")), "example");
    expect(result.posts).toHaveLength(1); expect(result.posts[0].text).toBe("正文");
  });
  it("fails loudly for a login/error page instead of treating it as empty history", () => {
    expect(() => parseXPublicPage("<html><h1>登录 X</h1></html>", "example")).toThrow(/未返回/);
    expect(() => parseXPublicPage(page('<article><a href="/example/status/111">date</a></article>'), "example")).toThrow();
  });
  it("handles the data-testid markup with time elements", () => {
    const html = page('<article data-testid="tweet"><div data-testid="User-Name"><a href="/example">真实作者</a><a href="/example/status/111"><time datetime="2026-10-13T08:00:00Z">昨天</time></a></div><div data-testid="tweetText">正文</div>' + image + '</article>');
    expect(parseXPublicPage(html, "example").posts[0]).toMatchObject({ text: "正文", publishedAt: "2026-10-13T08:00:00.000Z" });
  });
  it("uses OR within media selection and AND across groups, with a date boundary", () => {
    const post = parseXPublicPage(page(body("111", "正文", image, "example", body("222", "引用", '<video poster="https://pbs.twimg.com/video_thumb/test.jpg"></video>', "another"))), "example").posts[0];
    const settings = xSelections.parse({ mediaKinds: ["photo", "video"] });
    expect(xMatches(post, settings, new Date("2026-10-14"))).toBe(true);
    expect(xMatches(post, { ...settings, postKinds: ["original"] }, new Date("2026-10-14"))).toBe(false);
    expect(xMatches(post, { ...settings, mediaKinds: ["text"] }, new Date("2026-10-14"))).toBe(false);
    expect(xMatches(post, settings, new Date("2027-01-01"))).toBe(false);
    expect(xSelections.safeParse({ postKinds: [] }).success).toBe(false);
  });
  it("selects the highest real MP4 and rejects untrusted hosts and HLS alternatives", () => {
    const post = parseXPublicPage(page(body("111", "视频正文", '<video poster="https://pbs.twimg.com/amplify_video_thumb/999/img/a.jpg"></video>')), "example").posts[0];
    applyXVideoDetails(post, { id_str: "111", mediaDetails: [{ type: "video", video_info: { variants: [
      { content_type: "video/mp4", bitrate: 100, url: "https://video.twimg.com/amplify_video/999/vid/640x360/a.mp4" },
      { content_type: "video/mp4", bitrate: 1000, url: "https://video.twimg.com/amplify_video/999/vid/1922x1080/b.mp4" },
      { content_type: "application/x-mpegURL", url: "https://video.twimg.com/amplify_video/999/pl/a.m3u8" },
      { content_type: "video/mp4", bitrate: 9999, url: "https://video.twimg.com.evil.test/amplify_video/999/vid/4096x2160/c.mp4" },
    ] } }] });
    expect(post.media[0]).toMatchObject({ width: 1922, height: 1080 });
    expect(post.media[0].variants.map(item => item.height)).toEqual([1080, 360]);
    expect(post.media[0].url).toContain("1922x1080");
  });
  it("does not attach a different tweet's video to the requested post", () => {
    const post = parseXPublicPage(page(body("111", "视频正文", '<video poster="https://pbs.twimg.com/video_thumb/a.jpg"></video>')), "example").posts[0];
    applyXVideoDetails(post, { id_str: "222", mediaDetails: [{ type: "video", video_info: { variants: [{ content_type: "video/mp4", url: "https://video.twimg.com/1920x1080/a.mp4" }] } }] });
    expect(post.media[0].url).toBeNull();
  });
});
