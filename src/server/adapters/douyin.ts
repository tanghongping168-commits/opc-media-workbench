import { z } from "zod";
import type { NormalizedItem } from "@/contracts/sources";
import { DomainError } from "../errors";

export function parseDouyinLink(value: string): { kind: "user"; secUid: string; url: string } | { kind: "search"; keyword: string; url: string } | { kind: "short"; url: string } {
  const link = value.trim().match(/https:\/\/[^\s<>"，。]+/)?.[0] ?? value.trim();
  let url: URL;
  try { url = new URL(link); } catch { throw new DomainError("DOUYIN_URL_INVALID", "请粘贴抖音博主主页、主页分享短链接或搜索链接。"); }
  if (url.protocol !== "https:" || url.port || url.username || url.password || !["www.douyin.com", "douyin.com", "v.douyin.com", "m.douyin.com", "www.iesdouyin.com", "iesdouyin.com"].includes(url.hostname))
    throw new DomainError("DOUYIN_URL_INVALID", "仅支持抖音官方 HTTPS 主页或分享链接。");
  if (url.hostname === "v.douyin.com" && /^\/[\w-]+\/?$/.test(url.pathname)) return { kind: "short", url: url.toString() };
  const user = url.pathname.match(/^\/(?:share\/)?user\/([\w-]{10,128})\/?$/);
  if (user) return { kind: "user", secUid: user[1], url: "https://www.douyin.com/user/" + user[1] };
  const search = url.pathname.match(/^\/search\/([^/]+)\/?$/);
  if (search) {
    let keyword: string;
    try { keyword = decodeURIComponent(search[1]).trim(); } catch { throw new DomainError("DOUYIN_URL_INVALID", "抖音搜索关键词无效。"); }
    if (!keyword || keyword.length > 80) throw new DomainError("DOUYIN_URL_INVALID", "搜索关键词需为 1–80 个字符。");
    return { kind: "search", keyword, url: "https://www.douyin.com/search/" + encodeURIComponent(keyword) + "?type=user" };
  }
  throw new DomainError("DOUYIN_URL_INVALID", "请使用博主主页链接（/user/…）；单条视频链接不能订阅博主。");
}
export function douyinImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password || !["douyinpic.com", "byteimg.com", "ibytedtos.com", "bdxiguastatic.com", "pstatp.com"].some(host => url.hostname === host || url.hostname.endsWith("." + host))) return null;
    return url.toString();
  } catch { return null; }
}
const image = z.object({ url_list: z.array(z.string()).optional() }).optional();
const aweme = z.object({
  aweme_id: z.string().regex(/^\d{10,30}$/), desc: z.string(), create_time: z.number().int().nonnegative(),
  author: z.object({ sec_uid: z.string(), nickname: z.string(), avatar_thumb: image }),
  video: z.object({ duration: z.number().nonnegative().optional(), cover: image, origin_cover: image }).optional(),
  statistics: z.object({ digg_count: z.number().nonnegative().optional(), comment_count: z.number().nonnegative().optional(), play_count: z.number().nonnegative().optional() }).optional(),
});
export function parseDouyinPage(raw: unknown, secUid: string, cursor = "0") {
  const envelope = z.object({ status_code: z.number(), aweme_list: z.array(z.unknown()).max(100).nullable().optional(), has_more: z.union([z.literal(0), z.literal(1), z.boolean()]).optional(), max_cursor: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)]).optional() }).safeParse(raw);
  if (!envelope.success) throw new DomainError("DOUYIN_RESPONSE_INVALID", "抖音视频列表无法识别，请登录或完成验证后重试。", 502);
  if (envelope.data.status_code !== 0) throw new DomainError("DOUYIN_ACCESS_REQUIRED", "抖音暂时不允许读取作品，请点击“连接抖音”登录或完成验证后重试。", 502);
  const data = envelope.data;
  if (data.has_more === undefined || data.max_cursor === undefined || !Array.isArray(data.aweme_list)) throw new DomainError("DOUYIN_RESPONSE_INVALID", "抖音没有返回完整分页信息，导入进度已保留。", 502);
  const rows = data.aweme_list.map(row => aweme.safeParse(row));
  if (rows.some(row => !row.success || row.data.author.sec_uid !== secUid)) throw new DomainError("DOUYIN_RESPONSE_INVALID", "作品列表包含无法识别或不属于此博主的条目，进度未前移。", 502);
  const nextCursor = String(data.max_cursor), hasNext = Boolean(data.has_more);
  if (hasNext && (!data.aweme_list.length || nextCursor === cursor || nextCursor === "0")) throw new DomainError("DOUYIN_CURSOR_STALLED", "抖音分页未继续前进，已停止本次同步。", 502);
  const videos = rows.map(row => { if (!row.success) throw new Error("Invalid row"); return row.data; });
  const items: NormalizedItem[] = videos.map(video => ({
    platform: "douyin", type: "video", externalId: video.aweme_id,
    originalUrl: "https://www.douyin.com/video/" + video.aweme_id,
    title: (video.desc.trim() || "抖音作品 " + video.aweme_id).slice(0, 500), description: video.desc.slice(0, 10000),
    author: video.author.nickname.slice(0, 120), publishedAt: new Date(video.create_time * 1000),
    coverUrl: douyinImage(video.video?.cover?.url_list?.[0] ?? video.video?.origin_cover?.url_list?.[0]),
    metrics: { likes: video.statistics?.digg_count ?? null, comments: video.statistics?.comment_count ?? null, views: video.statistics?.play_count ?? null, duration: video.video?.duration != null ? video.video.duration / 1000 : null },
  }));
  return { items, hasNext, nextCursor, name: videos[0]?.author.nickname.slice(0, 120), avatarUrl: douyinImage(videos[0]?.author.avatar_thumb?.url_list?.[0]) };
}
