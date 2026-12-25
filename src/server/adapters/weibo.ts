import { parseHTML } from "linkedom";
import type { XBody, XMedia, XPost, XPublicPage, XSelections } from "@/contracts/x";
import { DomainError } from "../errors";
import { readWeiboJson } from "../weibo-session";

// The endpoint and card anatomy were reviewed against Chilfish/Weibo-archiver
// (Apache-2.0). This adapter normalizes official responses to our own post model.
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const array = (value: unknown) => Array.isArray(value) ? value : [];
const str = (value: unknown) => typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
const positive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
export function weiboUid(input: string) {
  const match = input.trim().match(/^https:\/\/(?:www\.)?weibo\.com\/u\/(\d{5,20})\/?(?:\?[^#]*)?$/);
  if (!match) throw new DomainError("WEIBO_URL_INVALID", "请填写微博用户主页，例如 https://weibo.com/u/2645036510。");
  return match[1];
}
export function weiboMediaUrl(input: unknown, video = false): string | null {
  try {
    const url = new URL(str(input).replace(/^http:/, "https:").replace(/^\/\//, "https://"));
    const allowed = video ? ["weibocdn.com"] : ["sinaimg.cn", "weibocdn.com"];
    return url.protocol === "https:" && !url.port && !url.username && !url.password && allowed.some(host => url.hostname === host || url.hostname.endsWith("." + host)) ? url.href : null;
  } catch { return null; }
}
function safeLink(input: unknown): string | null {
  try { const url = new URL(str(input), "https://weibo.com"); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
export function weiboText(input: unknown) {
  const { document } = parseHTML("<div id='body'>" + str(input).slice(0, 200_000) + "</div>");
  const body = document.getElementById("body")!;
  body.querySelectorAll("script,style,iframe,object").forEach(node => node.remove());
  const links = [...body.querySelectorAll("a[href]")].flatMap(node => { const url = safeLink(node.getAttribute("href")); return url ? [{ label: node.textContent || "查看链接", url }] : []; });
  body.querySelectorAll("br").forEach(node => node.replaceWith("\n"));
  body.querySelectorAll("img").forEach(node => node.replaceWith(node.getAttribute("alt") || ""));
  return { text: (body.textContent || "").trim().normalize("NFC"), links };
}
function body(raw: RecordValue, prefix = ""): XBody | null {
  const user = record(raw.user), uid = str(user.idstr || user.id), postId = str(raw.idstr || raw.id);
  if (!/^\d+$/.test(postId) || !/^\d+$/.test(uid)) return null;
  const bid = str(raw.mblogid || raw.bid || postId);
  if (!/^[a-zA-Z0-9]+$/.test(bid)) return null;
  const text = weiboText(raw.text), media: XMedia[] = [];
  if (typeof raw.text_raw === "string") text.text = raw.text_raw.slice(0, 100_000).normalize("NFC");
  // Modern timelines often leave HTML text empty and put link cards in
  // url_struct. Preserve the raw text and expose the actual card title/target.
  for (const value of array(raw.url_struct)) {
    const link = record(value), url = safeLink(link.h5_target_url || link.long_url || link.short_url || link.ori_url);
    if (url && !text.links.some(item => item.url === url)) text.links.push({ label: str(link.url_title) || "查看链接", url });
  }
  const pics = array(raw.pic_ids).map(id => record(record(raw.pic_infos)[str(id)]));
  if (!pics.length) pics.push(...array(raw.pics).map(record));
  pics.slice(0, 18).forEach((pic, index) => {
    const large = record(pic.largest || pic.original || pic.large), url = weiboMediaUrl(large.url || pic.url);
    if (url) media.push({ id: prefix + postId + "-photo-" + index, kind: "photo", url, poster: weiboMediaUrl(record(pic.bmiddle).url) || url, width: positive(large.width), height: positive(large.height), alt: "微博图片 " + (index + 1), variants: [] });
  });
  const page = record(raw.page_info), info = record(page.media_info);
  const pageUrl = safeLink(page.page_url);
  if (pageUrl && page.page_title && !text.links.some(item => item.url === pageUrl || item.label === str(page.page_title))) text.links.push({ label: str(page.page_title), url: pageUrl });
  const variants: XMedia["variants"] = [];
  for (const value of array(info.playback_list)) {
    const play = record(record(value).play_info), url = weiboMediaUrl(play.url, true);
    if (url && !variants.some(item => item.url === url)) variants.push({ url, bitrate: Number(play.bitrate) || 0, width: positive(play.width), height: positive(play.height) });
  }
  for (const key of ["stream_url_hd", "mp4_720p_mp4", "mp4_hd_url", "stream_url", "mp4_sd_url"]) {
    const url = weiboMediaUrl(info[key], true);
    if (url && !variants.some(item => item.url === url)) variants.push({ url, bitrate: 0, width: null, height: key.includes("720") ? 720 : null });
  }
  variants.sort((a, b) => (b.height || 0) - (a.height || 0) || b.bitrate - a.bitrate);
  if (variants.length || page.type === "video" || info.object_id) media.push({ id: prefix + postId + "-video", kind: "video", url: variants[0]?.url || null, poster: weiboMediaUrl(record(page.page_pic).url || page.page_pic || info.poster), width: variants[0]?.width || null, height: variants[0]?.height || null, alt: str(page.page_title) || "微博视频", variants });
  const timestamp = new Date(str(raw.created_at));
  return { postId, url: "https://weibo.com/" + uid + "/" + bid, author: str(user.screen_name) || uid, handle: uid, avatarUrl: weiboMediaUrl(user.avatar_hd || user.profile_image_url), ...text, publishedAt: Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null, media, truncated: !!raw.isLongText, stats: { likes: Number(raw.attitudes_count) || 0, comments: Number(raw.comments_count) || 0, reposts: Number(raw.reposts_count) || 0 } };
}
export function parseWeiboPost(value: unknown): XPost | null {
  const raw = record(value), own = body(raw);
  if (!own) return null;
  const quote = body(record(raw.retweeted_status), "quote-");
  return { ...own, kind: quote || raw.retweeted_status ? "repost" : "original", quote, pinned: raw.isTop === 1 || raw.isTop === true || raw.is_top === 1 };
}
export function parseWeiboPage(value: unknown) {
  const root = record(value), data = record(root.data);
  if (root.ok !== 1 || !Array.isArray(data.list)) throw new DomainError("WEIBO_LOGIN_REQUIRED", "微博未返回时间线，请检查 Cookie 或在微博完成登录验证。", 409);
  return { raws: data.list, sinceId: str(data.since_id), posts: data.list.flatMap(value => { const post = parseWeiboPost(value); return post ? [post] : []; }) };
}
export async function readWeiboPage(ownerId: string, uid: string, settings: XSelections, cursor: string | null, signal?: AbortSignal): Promise<XPublicPage> {
  const page = cursor && /^\d{1,5}$/.test(cursor) ? Number(cursor) : 1;
  // Bound each worker batch; the next job resumes the next page. Never label a
  // partial timeline as complete simply because some records could not parse.
  const raw = await readWeiboJson(ownerId, `/statuses/mymblog?uid=${uid}&page=${page}&feature=0`, signal);
  const parsed = parseWeiboPage(raw);
  if (parsed.raws.length && !parsed.posts.length) throw new DomainError("WEIBO_RESPONSE_CHANGED", "微博数据结构发生变化，本次结果未覆盖已保存内容。", 502);
  for (let i = 0; i < parsed.posts.length; i++) {
    const post = parsed.posts[i];
    for (const target of [post, post.quote].filter(Boolean) as XBody[]) {
      if (!target.truncated) continue;
      try {
        const detail = record(await readWeiboJson(ownerId, "/statuses/longtext?id=" + new URL(target.url).pathname.split("/").pop(), signal));
        const content = record(detail.data).longTextContent;
        if (detail.ok === 1 && typeof content === "string") { Object.assign(target, weiboText(content)); target.truncated = false; }
      } catch (error) { signal?.throwIfAborted(); if (error instanceof DomainError && error.code === "RATE_LIMITED") throw error; /* Keep visible text and its incomplete label. */ }
    }
  }
  const dated = parsed.posts.filter(post => !post.pinned && post.publishedAt);
  const cutoff = Date.now() - settings.days * 86400000;
  const exhausted = !parsed.raws.length || record(record(raw).data).since_id === 0;
  const pastWindow = dated.length > 0 && dated.every(post => new Date(post.publishedAt!).getTime() < cutoff);
  let user = record(record(parsed.raws[0]).user);
  if (page === 1 || !user.screen_name) {
    const profile = record(await readWeiboJson(ownerId, "/profile/info?uid=" + uid, signal));
    if (profile.ok !== 1 || !record(record(profile.data).user).screen_name) throw new DomainError("WEIBO_PROFILE_UNAVAILABLE", "微博账号信息暂不可用，请稍后重试。", 502);
    user = record(record(profile.data).user);
  }
  return { profile: { handle: uid, name: str(user.screen_name) || uid, avatarUrl: weiboMediaUrl(user.avatar_hd || user.profile_image_url), url: "https://weibo.com/u/" + uid }, posts: parsed.posts, coverage: "weibo_session", fetchedAt: new Date().toISOString(), history: { nextCursor: exhausted || pastWindow ? null : String(page + 1), pageCount: 1, stopReason: exhausted ? "platform_end" : pastWindow ? "time_window" : "batch_limit" } };
}
