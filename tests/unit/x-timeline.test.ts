import { describe, expect, it, vi } from "vitest";
import { parseXTimeline } from "@/server/adapters/x-timeline";
import { xConnected } from "@/server/x-session";

vi.mock("node:fs/promises", () => ({ readFile: vi.fn(), access: vi.fn() }));
import { readFile, access } from "node:fs/promises";
const profile = { core: { screen_name: "example", name: "作者" }, avatar: { image_url: "https://pbs.twimg.com/profile_images/a.jpg" } };
function tweet(id: string, handle = "example") {
  return { rest_id: id, core: { user_results: { result: { ...profile, core: { ...profile.core, screen_name: handle } } } }, legacy: { full_text: "短正文", created_at: "Wed Oct 14 00:00:00 +0000 2026", is_quote_status: false } };
}
const page = (rows: unknown[]) => ({ ok: true, profile, rows, nextCursor: "next-page", pageCount: 2, stopReason: "batch_limit" });
describe("X authenticated timeline", () => {
  it("reads migrated author fields and complete note text, keeps quote video inside its quote and deduplicates pinned repeats", () => {
    const quote = { ...tweet("2", "another"), legacy: { ...tweet("2").legacy, extended_entities: { media: [{ type: "video", media_url_https: "https://pbs.twimg.com/amplify_video_thumb/99/a.jpg", video_info: { variants: [
      { content_type: "video/mp4", bitrate: 1000, url: "https://video.twimg.com/amplify_video/99/vid/1280x720/a.mp4" },
      { content_type: "video/mp4", bitrate: 2000, url: "https://video.twimg.com/amplify_video/99/vid/1920x1080/a.mp4" },
      { content_type: "video/mp4", bitrate: 9000, url: "https://video.twimg.com.evil.test/a.mp4" },
    ] } }] } } };
    const root = { ...tweet("1"), note_tweet: { note_tweet_results: { result: { text: "完整的长正文 &amp; 信息", entity_set: { urls: [{ expanded_url: "javascript:alert(1)" }, { expanded_url: "https://example.com/read", display_url: "原文" }] } } } }, quoted_status_result: { result: quote } };
    const result = parseXTimeline(page([{ tweet: root, pinned: true }, { tweet: root, pinned: true }]), "example");
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0]).toMatchObject({ kind: "quote", text: "完整的长正文 & 信息", publishedAt: "2026-10-14T00:00:00.000Z", media: [], quote: { postId: "2", handle: "another", media: [{ width: 1920, height: 1080, variants: expect.any(Array) }] } });
    expect(result.posts[0].links).toEqual([{ label: "原文", url: "https://example.com/read" }]);
    expect(result.posts[0].quote?.media[0].variants).toHaveLength(2);
    expect(result).toMatchObject({ coverage: "authenticated_timeline", history: { nextCursor: "next-page", pageCount: 2 } });
  });
  it("keeps reply/repost classification and rejects mismatched accounts or unrecognized rows", () => {
    const reply = { ...tweet("3"), legacy: { ...tweet("3").legacy, in_reply_to_status_id_str: "9" } };
    const repost = { ...tweet("4"), legacy: { ...tweet("4").legacy, retweeted_status_result: { result: tweet("5", "original") } } };
    expect(parseXTimeline(page([{ tweet: reply, pinned: false }, { tweet: repost, pinned: false }]), "example").posts.map(post => post.kind)).toEqual(["reply", "repost"]);
    expect(() => parseXTimeline(page([{ tweet: tweet("6", "other"), pinned: false }]), "example")).toThrow();
    expect(() => parseXTimeline({ ...page([]), profile: { core: { screen_name: "other" } } }, "example")).toThrow();
    expect(() => parseXTimeline(page([{ tweet: { rest_id: "7" }, pinned: false }]), "example")).toThrow();
  });
  it("uses a saved session only for its bound workbench owner", async () => {
    vi.mocked(readFile).mockResolvedValue(JSON.stringify({ ownerId: "connected-owner" }));
    vi.mocked(access).mockResolvedValue(undefined);
    expect(await xConnected("another-owner")).toBe(false);
    expect(access).not.toHaveBeenCalled();
    expect(await xConnected("connected-owner")).toBe(true);
    vi.mocked(readFile).mockRejectedValue(new Error("Missing"));
    expect(await xConnected("connected-owner")).toBe(false);
  });
});
