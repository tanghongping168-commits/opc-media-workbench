import { z } from "zod";
import { xPost, type XBody, type XMedia, type XPublicPage } from "@/contracts/x";
import { xHandle, xMediaUrl } from "./x";
import { DomainError } from "../errors";

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const string = (value: unknown) => typeof value === "string" ? value : "";
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const unwrap = (value: unknown) => { const row = object(value); return object(row.tweet || row); };
const date = (value: unknown) => { const parsed = new Date(string(value)); return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null; };
function link(value: unknown) {
  try { const url = new URL(string(value)); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
function body(value: unknown): XBody | null {
  const tweet = unwrap(value), legacy = object(tweet.legacy), user = object(object(object(tweet.core).user_results).result);
  const core = object(user.core), oldUser = object(user.legacy), handle = string(core.screen_name || oldUser.screen_name);
  const postId = string(tweet.rest_id || legacy.id_str);
  if (!/^\d+$/.test(postId) || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
  const note = object(object(object(tweet.note_tweet).note_tweet_results).result);
  const text = string(note.text || legacy.full_text).replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").slice(0, 100_000);
  const entities = object(note.entity_set || legacy.entities);
  const links = array(entities.urls).flatMap(value => { const item = object(value), url = link(item.expanded_url || item.url); return url ? [{ label: string(item.display_url) || url, url }] : []; }).slice(0, 30);
  const media: XMedia[] = array(object(legacy.extended_entities).media).flatMap((value, index) => {
    const item = object(value), type = string(item.type), poster = xMediaUrl(string(item.media_url_https));
    if (!poster || !["photo", "video", "animated_gif"].includes(type)) return [];
    const size = object(item.original_info), width = Number(size.width) || null, height = Number(size.height) || null;
    const variants = array(object(item.video_info).variants).flatMap(value => {
      const variant = object(value), url = xMediaUrl(string(variant.url), true);
      if (!url || variant.content_type !== "video/mp4") return [];
      const match = new URL(url).pathname.match(/\/(\d+)x(\d+)\//);
      return [{ url, bitrate: Number(variant.bitrate) || 0, width: match ? Number(match[1]) : null, height: match ? Number(match[2]) : null }];
    }).sort((a, b) => (b.height || 0) - (a.height || 0) || b.bitrate - a.bitrate);
    return [{ id: postId + "-" + type + "-" + index, kind: type === "photo" ? "photo" as const : type === "animated_gif" ? "gif" as const : "video" as const, url: type === "photo" ? poster : variants[0]?.url || null, poster, width: variants[0]?.width || width, height: variants[0]?.height || height, alt: string(item.ext_alt_text) || (type === "photo" ? "帖子图片" : "帖子视频"), variants }];
  });
  return { postId, url: `https://x.com/${handle}/status/${postId}`, author: string(core.name || oldUser.name) || handle, handle, avatarUrl: xMediaUrl(string(object(user.avatar).image_url || oldUser.profile_image_url_https)), text, publishedAt: date(legacy.created_at), links, media, truncated: false };
}
const envelope = z.object({ ok: z.literal(true), profile: z.unknown(), rows: z.array(z.object({ tweet: z.unknown(), pinned: z.boolean() })).max(100), nextCursor: z.string().max(4096).nullable(), pageCount: z.number().int().min(1).max(3), stopReason: z.enum(["batch_limit", "time_window", "platform_end"]) });
export function parseXTimeline(raw: unknown, input: string): XPublicPage {
  const parsed = envelope.safeParse(raw), handle = xHandle(input);
  if (!parsed.success) throw new DomainError("X_TIMELINE_INVALID", "X 历史列表格式已变化，已获取的内容会保留。", 502);
  const data = parsed.data, profile = object(data.profile), core = object(profile.core), legacy = object(profile.legacy);
  if (string(core.screen_name || legacy.screen_name).toLowerCase() !== handle) throw new DomainError("X_TIMELINE_INVALID", "X 返回了不匹配的账号，进度未更新。", 502);
  const posts = new Map<string, z.infer<typeof xPost>>();
  for (const row of data.rows) {
    const tweet = unwrap(row.tweet), root = body(tweet), legacy = object(tweet.legacy);
    if (!root) throw new DomainError("X_TIMELINE_INVALID", "X 帖子字段无法识别，进度未更新。", 502);
    const retweet = object(legacy.retweeted_status_result), quoted = object(tweet.quoted_status_result);
    const repost = !!retweet.result;
    if (root.handle.toLowerCase() !== handle && !repost) throw new DomainError("X_TIMELINE_INVALID", "X 列表包含其他账号条目，进度未更新。", 502);
    const post = xPost.parse({ ...root, pinned: row.pinned, kind: repost ? "repost" : legacy.in_reply_to_status_id_str ? "reply" : legacy.is_quote_status || quoted.result ? "quote" : "original", quote: body(retweet.result || quoted.result) });
    posts.set(post.postId, post);
  }
  return { profile: { handle, name: string(core.name || legacy.name) || handle, avatarUrl: xMediaUrl(string(object(profile.avatar).image_url || legacy.profile_image_url_https)), url: "https://x.com/" + handle }, posts: [...posts.values()], coverage: "authenticated_timeline", fetchedAt: new Date().toISOString(), history: { nextCursor: data.nextCursor, pageCount: data.pageCount, stopReason: data.stopReason } };
}
