import type { NormalizedItem } from "@/contracts/sources";
import type { YoutubeCursor, YoutubeSection } from "@/contracts/youtube";
import { DomainError } from "../errors";
import { safeFetch } from "../extraction/safe-fetch";

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown) => typeof value === "string" ? value : "";
function text(value: unknown): string {
  if (typeof value === "string") return value;
  const r = obj(value);
  return str(r.simpleText) || str(r.content) || list(r.runs).map(run => str(obj(run).text)).join("");
}
function nodes(value: unknown, key: string): Obj[] {
  if (!value || typeof value !== "object") return [];
  const r = obj(value);
  return [...(r[key] ? [obj(r[key])] : []), ...Object.values(value).flatMap(child => nodes(child, key))];
}
const malformed = () => new DomainError("YOUTUBE_RESPONSE_CHANGED", "YouTube 返回的列表无法识别，进度已保留；请稍后重试。", 502);
const headers = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.7" };

export function parseYoutubeChannelLink(input: string) {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new DomainError("YOUTUBE_LINK_INVALID", "请填写 YouTube 频道主页链接。"); }
  if (url.protocol !== "https:" || !["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname) || url.username || url.password || url.port) throw new DomainError("YOUTUBE_LINK_INVALID", "仅支持 https://www.youtube.com/ 的频道主页。");
  const parts = url.pathname.split("/").filter(Boolean);
  const root = parts[0]?.startsWith("@") && /^@[\p{L}\p{N}_.%-]{3,100}$/u.test(parts[0]) ? "/" + parts[0]
    : parts[0] === "channel" && /^UC[\w-]{22}$/.test(parts[1] || "") ? "/channel/" + parts[1]
    : ["c", "user"].includes(parts[0]) && /^[\w.%-]{1,100}$/.test(parts[1] || "") ? "/" + parts[0] + "/" + parts[1] : "";
  const consumed = parts[0]?.startsWith("@") ? 1 : 2;
  if (!root || parts.length > consumed + 1 || parts[consumed] && !["featured", "videos", "shorts", "streams", "playlists", "community", "about"].includes(parts[consumed])) throw new DomainError("YOUTUBE_LINK_INVALID", "请填写频道主页，不能使用单条视频或搜索页链接。");
  return "https://www.youtube.com" + root;
}

// Parse JSON only. Never execute JavaScript embedded in a remote page.
export function youtubePageData(html: string, variable = "ytInitialData"): Obj {
  const jsonId = variable === "ytInitialData" ? "yt-initial-data" : "yt-initial-player-response";
  const embedded = html.match(new RegExp('<script[^>]*id=["\']' + jsonId + '["\'][^>]*>([\\s\\S]*?)</script>'));
  if (embedded) { try { return obj(JSON.parse(embedded[1])); } catch { throw malformed(); } }
  const marker = new RegExp("(?:var\\s+" + variable + "\\s*=\\s*|" + variable + "\\s*=\\s*)").exec(html);
  if (!marker) throw malformed();
  let rest = html.slice(marker.index + marker[0].length);
  if (rest[0] === "'") {
    const end = rest.indexOf(";</script>");
    if (end < 0) throw malformed();
    const literal = rest.slice(1, end - 1);
    try { rest = JSON.parse('"' + literal.replace(/\\x([0-9a-f]{2})/gi, "\\u00$1").replace(/\\'/g, "'").replace(/"/g, '\\"') + '"'); } catch { throw malformed(); }
  }
  // Find the balanced JSON object, respecting escaped string quotes.
  let depth = 0, quoted = false, escaped = false;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (quoted) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) { try { return obj(JSON.parse(rest.slice(0, i + 1))); } catch { throw malformed(); } }
  }
  throw malformed();
}
export function youtubeImage(input: unknown) {
  try { const u = new URL(str(input)); return u.protocol === "https:" && !u.username && !u.password && !u.port && /(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com)$/.test(u.hostname) ? u.toString() : null; } catch { return null; }
}
export async function resolveYoutubeChannel(input: string, signal?: AbortSignal) {
  const url = parseYoutubeChannelLink(input);
  const response = await safeFetch(url + "/videos?hl=zh-TW", { headers, maxBytes: 6_000_000, timeoutMs: 25000, signal });
  const data = youtubePageData(response.text), metadata = obj(obj(data.metadata).channelMetadataRenderer);
  const channelId = str(metadata.externalId), name = str(metadata.title);
  if (!/^UC[\w-]{22}$/.test(channelId) || !name) throw new DomainError("YOUTUBE_CHANNEL_UNAVAILABLE", "无法读取此 YouTube 频道，请检查频道是否公开及网络连接。", 502);
  const avatarUrl = youtubeImage(obj(list(obj(metadata.avatar).thumbnails).at(-1)).url);
  return { channelId, name, avatarUrl, url: "https://www.youtube.com/channel/" + channelId };
}

// A channel page exposes relative dates. Retain the latest possible time in that
// bucket so the retention boundary does not discard a potentially recent video.
// The UI explicitly marks these dates as approximate.
export function youtubePublishedDate(label: string, now = new Date()): Date | null {
  const absolute = label.match(/(20\d{2})[年/.-](\d{1,2})[月/.-](\d{1,2})/);
  if (absolute) { const date = new Date(`${absolute[1]}-${absolute[2].padStart(2, "0")}-${absolute[3].padStart(2, "0")}T00:00:00Z`); return Number.isFinite(date.getTime()) ? date : null; }
  const match = label.replace(/\u00a0/g, " ").match(/(\d+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|秒|分鐘|分钟|小時|小时|天|週|周|個月|个月|月|年)(?:\s*ago|前)/i);
  if (!match) return null;
  const n = Number(match[1]), unit = match[2].toLowerCase();
  const seconds = /^(second|sec|秒)/.test(unit) ? 1 : /^(minute|min|分鐘|分钟)/.test(unit) ? 60 : /^(hour|hr|小時|小时)/.test(unit) ? 3600 : /^(day|天)/.test(unit) ? 86400 : /^(week|週|周)/.test(unit) ? 604800 : /^(month|個月|个月|月)/.test(unit) ? 28 * 86400 : 365 * 86400;
  return new Date(now.getTime() - n * seconds * 1000);
}
function duration(label: string) { return /^\d+(?::\d{2}){1,2}$/.test(label) ? label.split(":").reduce((n, part) => n * 60 + Number(part), 0) : null; }
function views(label: string): number | null { const number = label.replace(/[,， ]/g, "").match(/^(\d+)(?:次觀看|次观看|views?)?$/); return number ? Number(number[1]) : null; }
export function parseYoutubeUploads(data: unknown, channelId: string, name: string, now = new Date(), section?: YoutubeSection) {
  const root = obj(data);
  if (root.error || list(root.alerts).some(alert => obj(obj(alert).alertRenderer).type === "ERROR")) throw malformed();
  let area = root.onResponseReceivedActions || root.onResponseReceivedEndpoints || root.continuationContents || root.contents;
  if (!area) throw malformed();
  if (section && root.contents && !root.onResponseReceivedActions && !root.onResponseReceivedEndpoints && !root.continuationContents) {
    const metadata = obj(obj(root.metadata).channelMetadataRenderer);
    if (metadata.externalId !== channelId) throw new DomainError("YOUTUBE_CHANNEL_MISMATCH", "频道身份不匹配，已停止同步。", 502);
    const tabs = nodes(root.contents, "tabRenderer");
    const matches = (tab: Obj) => {
      const url = str(obj(obj(obj(tab.endpoint).commandMetadata).webCommandMetadata).url);
      return url.split("?")[0].endsWith("/" + section);
    };
    if (!tabs.length) throw malformed();
    if (!tabs.some(matches)) return { items: [], nextToken: null, hasNext: false, rawCount: 0, unavailable: true };
    const selected = tabs.find(tab => tab.selected === true && matches(tab));
    if (!selected?.content) throw new DomainError("YOUTUBE_SECTION_MISMATCH", "YouTube 未返回所选栏目，已保留进度。", 502);
    area = selected.content;
  }
  const modern = nodes(area, "lockupViewModel").filter(v => v.contentType === "LOCKUP_CONTENT_TYPE_VIDEO");
  const legacy = [...nodes(area, "playlistVideoRenderer"), ...nodes(area, "videoRenderer"), ...nodes(area, "gridVideoRenderer"), ...nodes(area, "compactVideoRenderer")];
  const shorts = [...nodes(area, "shortsLockupViewModel"), ...nodes(area, "reelItemRenderer")];
  const raw = section === "shorts" ? shorts : modern.length ? modern : legacy;
  const replay = (video: Obj) => !video.upcomingEventData && video.isLive !== true && video.isUpcoming !== true && ![
    ...nodes(video.contentImage, "thumbnailBadgeViewModel").map(badge => str(badge.badgeStyle)),
    ...nodes(video, "metadataBadgeRenderer").map(badge => str(badge.style)),
    ...nodes(video, "thumbnailOverlayTimeStatusRenderer").map(badge => str(badge.style)),
  ].some(style => /LIVE|UPCOMING/.test(style));
  const items = raw.filter(video => section !== "streams" || replay(video)).map((video): NormalizedItem => {
    const id = str(video.contentId) || str(video.videoId) || str(nodes(video.onTap, "reelWatchEndpoint")[0]?.videoId);
    if (!/^[\w-]{11}$/.test(id)) throw malformed();
    const meta = obj(obj(video.metadata).lockupMetadataViewModel);
    const title = text(meta.title) || text(video.title) || text(obj(video.overlayMetadata).primaryText) || text(video.headline);
    if (!title) throw malformed();
    const parts = nodes(meta.metadata, "text").map(part => text(part));
    const label = parts.find(part => /ago|前|20\d{2}[年/.-]/.test(part)) || text(video.publishedTimeText) || text(video.videoInfo).split("•").at(-1)?.trim() || "";
    const badges = nodes(video.contentImage, "thumbnailBadgeViewModel");
    const time = text(video.lengthText) || badges.map(badge => str(badge.text)).find(value => /^\d+(?::\d{2}){1,2}$/.test(value)) || "";
    const owners = nodes(meta.image || video.shortBylineText, "browseEndpoint").map(endpoint => str(endpoint.browseId)).filter(id => id.startsWith("UC"));
    if (owners.some(id => id !== channelId)) throw new DomainError("YOUTUBE_CHANNEL_MISMATCH", "列表包含其他频道的视频，已停止导入。", 502);
    const coverUrl = section === "shorts" ? youtubeImage(obj(list(obj(obj(video.thumbnailViewModel).image).sources)[0]).url) || "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg" : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
    return { platform: "youtube", type: "video", externalId: id, originalUrl: "https://www.youtube.com/watch?v=" + id, title, description: "", author: name, coverUrl, publishedAt: youtubePublishedDate(label, now), metrics: { views: views(text(video.viewCountText)) ?? null, likes: null, comments: null, duration: duration(time), publishedLabel: label, dateApproximate: true, ...(section ? { youtubeSection: section } : {}) } };
  });
  const tokens = nodes(area, "continuationCommand").map(command => str(command.token)).filter(Boolean);
  const oldTokens = nodes(area, "nextContinuationData").map(command => str(command.continuation)).filter(Boolean);
  const nextToken = tokens[0] || oldTokens[0] || null;
  if (nextToken && !raw.length) throw malformed();
  if (!raw.length && !nodes(area, "playlistVideoListRenderer").length && !nodes(area, "richGridRenderer").length && !nodes(area, "messageRenderer").length && !nodes(area, "itemSectionRenderer").length && !nodes(area, "appendContinuationItemsAction").some(action => Array.isArray(action.continuationItems) && action.continuationItems.length === 0)) throw malformed();
  return { items: [...new Map(items.map(item => [item.externalId, item])).values()], nextToken, hasNext: !!nextToken, rawCount: raw.length, unavailable: false };
}
export async function readYoutubePage(cursor: YoutubeCursor, name: string, signal: AbortSignal) {
  const section = cursor.sections[cursor.sectionIndex];
  if (!section) throw malformed();
  let data: unknown, clientVersion = cursor.clientVersion, visitorData = cursor.visitorData;
  if (!cursor.nextToken) {
    const response = await safeFetch("https://www.youtube.com/channel/" + cursor.channelId + "/" + section + "?hl=zh-TW", { headers, maxBytes: 8_000_000, timeoutMs: 30000, signal });
    data = youtubePageData(response.text);
    const match = response.text.match(/ytcfg\.set\((\{.*?\})\);/s);
    let config: Obj;
    try { config = obj(JSON.parse(match?.[1] || "")); } catch { throw malformed(); }
    clientVersion = str(config.INNERTUBE_CLIENT_VERSION);
    visitorData = str(obj(obj(config.INNERTUBE_CONTEXT).client).visitorData);
    if (!clientVersion) throw malformed();
  } else {
    if (!clientVersion) throw malformed();
    const response = await safeFetch("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", { headers: { ...headers, "Content-Type": "application/json", Origin: "https://www.youtube.com" }, method: "POST", body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion, hl: "zh-TW", gl: "TW", ...(visitorData ? { visitorData } : {}) } }, continuation: cursor.nextToken }), maxBytes: 6_000_000, timeoutMs: 30000, signal });
    try { data = JSON.parse(response.text); } catch { throw malformed(); }
  }
  const page = parseYoutubeUploads(data, cursor.channelId, name, new Date(), section);
  if (page.nextToken && page.nextToken === cursor.nextToken) throw new DomainError("YOUTUBE_CURSOR_STALLED", "YouTube 分页未前进，已保留进度。", 502);
  if (section === "shorts") {
    // Shorts cards omit dates. Read public metadata with bounded concurrency so
    // the selected history window remains meaningful instead of importing all years.
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, page.items.length) }, async () => {
      while (index < page.items.length) {
        signal.throwIfAborted();
        const item = page.items[index++], details = await readYoutubeDetails(item.externalId!, signal);
        if (details.channelId !== cursor.channelId) throw new DomainError("YOUTUBE_CHANNEL_MISMATCH", "Shorts 作者与频道不匹配。", 502);
        item.publishedAt = details.publishedAt ? new Date(details.publishedAt) : null;
        item.description = details.description;
        item.metrics = { ...item.metrics, views: details.views, duration: details.duration, dateApproximate: false };
      }
    }));
  }
  return { ...page, clientVersion, visitorData };
}

export async function readYoutubeDetails(id: string, signal?: AbortSignal) {
  if (!/^[\w-]{11}$/.test(id)) throw malformed();
  const response = await safeFetch("https://www.youtube.com/watch?v=" + id + "&hl=zh-TW", { headers, maxBytes: 8_000_000, timeoutMs: 25000, signal });
  const data = youtubePageData(response.text, "ytInitialPlayerResponse"), details = obj(data.videoDetails), meta = obj(obj(data.microformat).playerMicroformatRenderer);
  if (details.videoId !== id || details.isPrivate === true) throw new DomainError("YOUTUBE_VIDEO_UNAVAILABLE", "此视频的公开简介暂不可用。", 502);
  const date = str(meta.publishDate) || str(meta.uploadDate);
  const publishedAt = date && Number.isFinite(new Date(date).getTime()) ? new Date(date).toISOString() : null;
  return { description: str(details.shortDescription).slice(0, 30000), publishedAt, title: str(details.title), channelId: str(details.channelId), duration: /^\d+$/.test(str(details.lengthSeconds)) ? Number(details.lengthSeconds) : null, views: /^\d+$/.test(str(details.viewCount)) ? Number(details.viewCount) : null };
}
