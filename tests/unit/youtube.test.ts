import { describe, expect, it } from "vitest";
import { parseYoutubeChannelLink, parseYoutubeUploads, youtubePageData, youtubePublishedDate, youtubeImage } from "@/server/adapters/youtube";
import { readYoutubeCursor, youtubeInput, youtubeSectionsInput } from "@/contracts/youtube";

const channelId = "UCi2GvcaxZCN-61a0co8Smnw";
const video = { lockupViewModel: { contentType: "LOCKUP_CONTENT_TYPE_VIDEO", contentId: "AIaf-Q5JdLs", metadata: { lockupMetadataViewModel: { title: { content: "原始中文标题" }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "1 個月前" } }] }] } }, image: { browseEndpoint: { browseId: channelId } } } }, contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBadgeViewModel: { text: "20:49" } }] } } } };
const continuation = { continuationItemViewModel: { continuationCommand: { innertubeCommand: { continuationCommand: { token: "public-next-token" } } } } };
const initial = (items: unknown[]) => ({ contents: { itemSectionRenderer: { contents: items } } });

describe("YouTube public uploads normalization", () => {
  it("defaults to videos and validates nonempty unique multi-selections", () => {
    expect(youtubeInput.parse({ url: "https://www.youtube.com/@creator" }).youtubeSections).toEqual(["videos"]);
    expect(youtubeSectionsInput.parse(["streams", "videos"])).toEqual(["videos", "streams"]);
    for (const selected of [[], ["videos", "videos"], ["podcasts"]]) expect(() => youtubeSectionsInput.parse(selected)).toThrow();
    expect(readYoutubeCursor({ channelId, nextToken: "old-uploads-token", historyComplete: true, pages: 9, imported: 702 })).toMatchObject({ sections: ["videos"], nextToken: null, completedSections: [], sectionIndex: 0, historyComplete: false, imported: 702 });
  });
  it("supports application/json initial-data scripts", () => {
    expect(youtubePageData('<script id="yt-initial-data" type="application/json">{"contents":{"test":1}}</script>')).toEqual({ contents: { test: 1 } });
  });
  it("reads only the selected requested tab and rejects a redirected tab", () => {
    const tab = (section: string, selected: boolean, content: object) => ({ tabRenderer: { selected, endpoint: { commandMetadata: { webCommandMetadata: { url: "/@creator/" + section } } }, content } });
    const data = { metadata: { channelMetadataRenderer: { externalId: channelId } }, contents: { tabs: [tab("featured", false, { itemSectionRenderer: { contents: [{ ...video, lockupViewModel: { ...video.lockupViewModel, contentId: "WRONG000001" } }] } }), tab("videos", true, { richGridRenderer: { contents: [video, continuation] } })] } };
    expect(parseYoutubeUploads(data, channelId, "频道", new Date(), "videos")).toMatchObject({ items: [{ externalId: "AIaf-Q5JdLs", metrics: { youtubeSection: "videos" } }], hasNext: true });
    expect(parseYoutubeUploads(data, channelId, "频道", new Date(), "shorts")).toMatchObject({ items: [], hasNext: false, unavailable: true });
    const wrong = { ...data, contents: { tabs: [tab("videos", false, {}), tab("streams", true, { richGridRenderer: { contents: [video] } })] } };
    expect(() => parseYoutubeUploads(wrong, channelId, "频道", new Date(), "videos")).toThrow(/所选栏目/);
  });
  it("normalizes Shorts and excludes live or scheduled streams by structured badges", () => {
    const short = { shortsLockupViewModel: { overlayMetadata: { primaryText: { content: "Shorts 标题" } }, onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: "SHORTS00001" } } } } };
    expect(parseYoutubeUploads({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [short, continuation] } }] }, channelId, "频道", new Date(), "shorts")).toMatchObject({ hasNext: true, items: [{ externalId: "SHORTS00001", title: "Shorts 标题", publishedAt: null, metrics: { youtubeSection: "shorts" } }] });
    const live = { lockupViewModel: { ...video.lockupViewModel, contentId: "LIVE0000001", contentImage: { thumbnailBadgeViewModel: { badgeStyle: "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE" } } } };
    const page = { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [video, live, continuation] } }] };
    expect(parseYoutubeUploads(page, channelId, "频道", new Date(), "streams")).toMatchObject({ hasNext: true, items: [{ externalId: "AIaf-Q5JdLs", metrics: { youtubeSection: "streams" } }] });
    expect(parseYoutubeUploads({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [live, continuation] } }] }, channelId, "频道", new Date(), "streams")).toMatchObject({ items: [], hasNext: true, rawCount: 1 });
  });
  it("canonicalizes handle and channel links and rejects arbitrary URLs", () => {
    expect(parseYoutubeChannelLink("https://www.youtube.com/@Notorious_3cm/featured?from=test")).toBe("https://www.youtube.com/@Notorious_3cm");
    expect(parseYoutubeChannelLink("https://m.youtube.com/channel/" + channelId + "/shorts")).toBe("https://www.youtube.com/channel/" + channelId);
    for (const url of ["http://www.youtube.com/@creator", "https://www.youtube.com.evil.test/@creator", "https://x@www.youtube.com/@creator", "https://www.youtube.com:8080/@creator", "https://www.youtube.com/watch?v=AIaf-Q5JdLs", "https://www.youtube.com/@creator/../../watch"]) expect(() => parseYoutubeChannelLink(url)).toThrow();
  });
  it("parses JSON with escaped quotes without executing page scripts", () => {
    const value = { title: 'a "title" } ; <script>bad()</script>', value: "你好" };
    expect(youtubePageData("var ytInitialData = " + JSON.stringify(value) + ";bad();")).toEqual(value);
    const escaped = JSON.stringify(value).replace(/[^a-zA-Z0-9]/g, ch => "\\x" + ch.charCodeAt(0).toString(16).padStart(2, "0"));
    // ASCII escaped mobile pages are decoded as a string, never evaluated.
    expect(youtubePageData("var ytInitialData = '" + JSON.stringify({ test: "a'b" }).replace(/./g, ch => "\\x" + ch.charCodeAt(0).toString(16).padStart(2, "0")) + "';</script>")).toEqual({ test: "a'b" });
    expect(escaped).toContain("\\x7b");
    expect(() => youtubePageData("var ytInitialData = alert(1);")).toThrow();
  });
  it("preserves Chinese titles, duration, relative dates and modern nested continuations", () => {
    const page = parseYoutubeUploads(initial([video, continuation]), channelId, "频道", new Date("2026-10-14T00:00:00Z"));
    expect(page).toMatchObject({ hasNext: true, nextToken: "public-next-token", items: [{ externalId: "AIaf-Q5JdLs", platform: "youtube", title: "原始中文标题", author: "频道", metrics: { duration: 1249, views: null, dateApproximate: true } }] });
    expect(page.items[0].publishedAt?.toISOString()).toBe("2026-09-16T00:00:00.000Z");
  });
  it("reads continuation actions even when an empty contents shell is present", () => {
    expect(parseYoutubeUploads({ contents: { tabs: [] }, onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [video, continuation] } }] }, channelId, "频道").items).toHaveLength(1);
    expect(parseYoutubeUploads(initial([video, video]), channelId, "频道")).toMatchObject({ hasNext: false, items: [expect.anything()] });
  });
  it("supports the older playlist renderer and preserves exact counts", () => {
    const old = { playlistVideoRenderer: { videoId: "AIaf-Q5JdLs", title: { runs: [{ text: "视频" }] }, lengthText: { simpleText: "1:02:03" }, publishedTimeText: { simpleText: "2 days ago" }, viewCountText: { simpleText: "1,234 views" } } };
    expect(parseYoutubeUploads(initial([old]), channelId, "频道").items[0]).toMatchObject({ metrics: { duration: 3723, views: 1234 } });
  });
  it("rejects access walls, malformed items and foreign channels without advancing progress", () => {
    for (const value of [{ error: {} }, { responseContext: {} }, { alerts: [{ alertRenderer: { type: "ERROR" } }] }, initial([continuation]), initial([{ lockupViewModel: { ...video.lockupViewModel, contentId: "../../bad" } }]), initial([{ lockupViewModel: { ...video.lockupViewModel, metadata: { lockupMetadataViewModel: { ...video.lockupViewModel.metadata.lockupMetadataViewModel, image: { browseEndpoint: { browseId: "UC_other" } } } } } }])]) expect(() => parseYoutubeUploads(value, channelId, "频道")).toThrow();
  });
  it("keeps unknown dates unknown and validates CDN image hosts", () => {
    expect(youtubePublishedDate("直播時間：3 小時前", new Date("2026-10-14T12:00:00Z"))?.toISOString()).toBe("2026-10-14T09:00:00.000Z");
    expect(youtubePublishedDate("LIVE")).toBeNull();
    expect(youtubeImage("https://i.ytimg.com/vi/x/hqdefault.jpg")).toBeTruthy();
    for (const url of ["https://ytimg.com.evil.test/x", "http://i.ytimg.com/x", "https://127.0.0.1/x", "javascript:alert(1)"]) expect(youtubeImage(url)).toBeNull();
  });
});
