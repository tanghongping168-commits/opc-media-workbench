import { parseHTML } from "linkedom";
import type { XBody, XMedia, XPost, XPublicPage } from "@/contracts/x";
import { DomainError } from "../errors";
import { safeFetch } from "../extraction/safe-fetch";

const reserved = new Set(["home", "explore", "search", "settings", "i", "login", "signup", "intent", "compose"]);
export function xHandle(input: string) {
  const match = input.trim().match(/^(?:https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/|@)?([A-Za-z0-9_]{1,15})\/?(?:\?[^#]*)?$/);
  if (!match || reserved.has(match[1].toLowerCase())) throw new DomainError("X_URL_INVALID", "请填写 X 账号主页，例如 https://x.com/sunyuchentron。");
  return match[1].toLowerCase();
}
export function xMediaUrl(input: string | null, video = false): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && url.hostname === (video ? "video.twimg.com" : "pbs.twimg.com") ? url.href : null;
  } catch { return null; }
}
function statusLink(input: string | null) {
  if (!input) return null;
  try {
    const url = new URL(input, "https://x.com");
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)$/);
    return url.protocol === "https:" && ["x.com", "www.x.com", "twitter.com"].includes(url.hostname) && match ? { handle: match[1], id: match[2], url: "https://x.com/" + match[1] + "/status/" + match[2] } : null;
  } catch { return null; }
}
function own(article: Element, selector: string) {
  return [...article.querySelectorAll(selector)].filter(node => node.closest("article,[data-testid=tweet]") === article);
}
function plain(node: Element | undefined) {
  if (!node) return "";
  const clone = node.cloneNode(true) as Element;
  clone.querySelectorAll("script,style,iframe").forEach(child => child.remove());
  clone.querySelectorAll("br").forEach(child => child.replaceWith("\n"));
  clone.querySelectorAll("img").forEach(child => child.replaceWith(child.getAttribute("alt") || ""));
  return (clone.textContent || "").trim().normalize("NFC").slice(0, 100_000);
}
function number(input: string | null) {
  const value = Number(input); return value > 0 && Number.isFinite(value) ? value : null;
}
function parseBody(article: Element): XBody | null {
  const linked = own(article, "a[href]").map(node => ({ node, status: statusLink(node.getAttribute("href")) })).find(item => item.status);
  if (!linked?.status) return null;
  const { handle, id: postId, url } = linked.status;
  const profileLinks = own(article, "a[href]").filter(node => {
    const href = node.getAttribute("href") || "";
    return href.toLowerCase() === "/" + handle.toLowerCase() || href.toLowerCase() === "https://x.com/" + handle.toLowerCase();
  });
  const author = profileLinks.map(node => plain(node)).find(text => text && !text.startsWith("@")) || handle;
  const bodyNode = own(article, '[data-testid="tweetText"],div[dir="auto"]').find(node => !node.closest('[data-testid="User-Name"]'));
  const text = plain(bodyNode);
  const links = [...(bodyNode?.querySelectorAll("a[href]") || [])].flatMap(node => {
    try {
      const link = new URL(node.getAttribute("href") || "", "https://x.com");
      return ["http:", "https:"].includes(link.protocol) && !link.username && !link.password ? [{ label: plain(node) || link.hostname, url: link.href }] : [];
    } catch { return []; }
  }).slice(0, 30);
  const avatar = own(article, "img").find(node => node.getAttribute("alt")?.toLowerCase() === "@" + handle.toLowerCase());
  const time = linked.node.querySelector("time") || own(article, "time[datetime]")[0];
  let timestamp = time?.getAttribute("datetime") || "";
  if (!timestamp) {
    // The timestamp is a literal argument next to the visible date label. Never execute page scripts.
    const formatter = linked.node.nextElementSibling;
    const script = formatter?.tagName.toLowerCase() === "script" ? formatter.textContent || "" : "";
    const match = script.includes("formatRelativePastTimestamp") && script.match(/"timestamp"\s*:\s*(\d{13})/);
    if (match) timestamp = new Date(Number(match[1])).toISOString();
  }
  const date = timestamp ? new Date(timestamp) : null;
  const publishedAt = date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  const media: XMedia[] = [];
  for (const image of own(article, "img")) {
    const imageUrl = xMediaUrl(image.getAttribute("src"));
    if (!imageUrl || !new URL(imageUrl).pathname.startsWith("/media/")) continue;
    if (media.some(item => item.url === imageUrl)) continue;
    media.push({ id: postId + "-photo-" + media.length, kind: "photo", url: imageUrl, poster: imageUrl, width: number(image.getAttribute("width")), height: number(image.getAttribute("height")), alt: image.getAttribute("alt") || "帖子图片", variants: [] });
  }
  for (const video of own(article, "video")) {
    const videoUrl = xMediaUrl(video.getAttribute("src") || video.querySelector("source")?.getAttribute("src") || null, true);
    media.push({ id: postId + "-video-" + media.length, kind: video.hasAttribute("loop") && video.hasAttribute("autoplay") ? "gif" : "video", url: videoUrl, poster: xMediaUrl(video.getAttribute("poster")), width: number(video.getAttribute("width")), height: number(video.getAttribute("height")), alt: "帖子视频", variants: [] });
  }
  if (!text && !media.length && !article.querySelector("article")) return null;
  const truncated = !!bodyNode?.querySelector('a[href*="/status/"]') && /Show more|显示更多|展开全文/i.test(bodyNode.textContent || "");
  return { postId, url, author, handle, avatarUrl: xMediaUrl(avatar?.getAttribute("src") || null), text, links, publishedAt, media, truncated };
}

export function parseXPublicPage(html: string, input: string, now = new Date()): XPublicPage {
  const handle = xHandle(input);
  const { document } = parseHTML(html);
  const heading = document.querySelector("h1");
  const name = plain(heading || undefined);
  const profileAvatar = [...document.querySelectorAll("img")].find(node => node.getAttribute("alt")?.toLowerCase() === "@" + handle);
  const posts: XPost[] = [];
  const top = [...document.querySelectorAll('article,[data-testid="tweet"]')].filter(node => !node.parentElement?.closest('article,[data-testid="tweet"]'));
  for (const article of top.slice(0, 100)) {
    const body = parseBody(article); if (!body || posts.some(post => post.postId === body.postId)) continue;
    const nested = article.querySelector("article");
    const quote = nested ? parseBody(nested) : null;
    const relation = own(article, '[data-testid="socialContext"]').map(node => plain(node)).join(" ") + " " + plain(article.firstElementChild || undefined).slice(0, 120);
    const repost = body.handle.toLowerCase() !== handle && /repost|转帖|转发/i.test(relation);
    if (body.handle.toLowerCase() !== handle && !repost) continue;
    const reply = own(article, '[data-testid="replyingTo"], [data-replying-to]').length > 0 || /^(?:Replying to|回复给)/.test(plain(bodyNodeBefore(article)));
    posts.push({ ...body, kind: repost ? "repost" : reply ? "reply" : nested ? "quote" : "original", pinned: /^\s*(?:Pinned|已置顶|置顶)(?:\s|$)/.test(relation), quote });
  }
  if (!name || (!posts.length && !/hasn[’']t posted|还没有发布|尚未发布/.test(document.body.textContent || ""))) {
    throw new DomainError("X_PUBLIC_PAGE_UNAVAILABLE", "X 未返回可读取的公开帖子，可能需要登录、遇到验证或页面结构已改变。已获取的内容会保留。", 502);
  }
  return { profile: { handle, name, avatarUrl: xMediaUrl(profileAvatar?.getAttribute("src") || null), url: "https://x.com/" + handle }, posts, coverage: "public_page", fetchedAt: now.toISOString() };
}
function bodyNodeBefore(article: Element) { return own(article, 'div[dir="auto"]')[0]?.previousElementSibling || undefined; }
export async function readXPublicPage(input: string, signal?: AbortSignal) {
  const handle = xHandle(input);
  const response = await safeFetch("https://x.com/" + handle, { signal, maxBytes: 4_000_000, timeoutMs: 25000, headers: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" } });
  if (!response.contentType.includes("text/html") || new URL(response.finalUrl).hostname !== "x.com") throw new DomainError("X_PUBLIC_PAGE_UNAVAILABLE", "X 未返回账号公开页面。", 502);
  const page = parseXPublicPage(response.text, handle);
  await enrichXVideos(page.posts, signal);
  return page;
}

type Syndicated = { id_str?: string; mediaDetails?: { type?: string; video_info?: { variants?: { content_type?: string; bitrate?: number; url?: string }[] } }[] };
export function applyXVideoDetails(body: XBody, raw: Syndicated) {
  if (raw.id_str !== body.postId) return;
  const details = (raw.mediaDetails || []).filter(item => item.type === "video" || item.type === "animated_gif");
  for (const media of body.media.filter(item => item.kind !== "photo")) {
    const posterId = media.poster?.match(/(?:amplify_video_thumb|ext_tw_video_thumb)\/(\d+)/)?.[1];
    const matching = details.find(detail => posterId && detail.video_info?.variants?.some(variant => variant.url?.includes("/" + posterId + "/"))) || (details.length === 1 && body.media.filter(item => item.kind !== "photo").length === 1 ? details[0] : undefined);
    if (!matching) continue;
    const variants = (matching.video_info?.variants || []).flatMap(variant => {
      const url = xMediaUrl(variant.url || null, true);
      if (!url || variant.content_type !== "video/mp4") return [];
      const size = new URL(url).pathname.match(/\/(\d+)x(\d+)\//);
      return [{ url, bitrate: Number(variant.bitrate) || 0, width: size ? Number(size[1]) : null, height: size ? Number(size[2]) : null }];
    }).sort((a, b) => (b.height || 0) - (a.height || 0) || b.bitrate - a.bitrate);
    if (variants.length) Object.assign(media, { url: variants[0].url, width: variants[0].width, height: variants[0].height, variants });
  }
}
export async function enrichXVideos(posts: XPost[], signal?: AbortSignal) {
  const bodies = posts.flatMap(post => [post, ...(post.quote ? [post.quote] : [])]).filter(body => body.media.some(media => media.kind !== "photo"));
  const unique = [...new Map(bodies.map(body => [body.postId, body])).values()].slice(0, 30);
  // Same public embed endpoint used by yt-dlp's Twitter extractor. No account secret is needed.
  for (let index = 0; index < unique.length; index += 3) {
    await Promise.all(unique.slice(index, index + 3).map(async body => {
      try {
        const token = ((Number(body.postId) / 1e15) * Math.PI).toString(36).replace(/[0.]/g, "");
        const result = await safeFetch("https://cdn.syndication.twimg.com/tweet-result?id=" + body.postId + "&token=" + token, { signal, timeoutMs: 12000, maxBytes: 2_000_000, headers: { "User-Agent": "Googlebot" } });
        const raw = JSON.parse(result.text) as Syndicated;
        for (const target of bodies.filter(target => target.postId === body.postId)) applyXVideoDetails(target, raw);
      } catch { signal?.throwIfAborted(); /* Keep the actual poster and original link if a media lookup fails. */ }
    }));
  }
}
