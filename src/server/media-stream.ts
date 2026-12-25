import { lookup } from "node:dns/promises";
import { request as httpsRequest, Agent } from "node:https";
import { Readable } from "node:stream";
import { isPublicIp } from "./extraction/safe-fetch";
import { DomainError } from "./errors";
import { resilientMediaResponse } from "./media-response";

const agent = new Agent({ keepAlive: true, maxSockets: 32 });
export function mediaUrl(input: string) {
  const url = new URL(input);
  const allowed = url.hostname === "video.twimg.com" || ["bilivideo.com", "bilivideo.cn", "douyinvod.com", "bytevod.com", "weibocdn.com"].some(host => url.hostname === host || url.hostname.endsWith("." + host)) || /^upos-[a-z0-9-]+\.akamaized\.net$/.test(url.hostname) || /^v\d+-dy-[a-z0-9-]+\.zjcdn\.com$/.test(url.hostname);
  if (!allowed || !["https:", "http:"].includes(url.protocol) || url.port || url.username || url.password) throw new DomainError("MEDIA_URL_REJECTED", "视频流地址不受支持。", 502);
  url.protocol = "https:";
  return url;
}
export function mediaRange(range: string | null) {
  if (!range) return null;
  const match = range.match(/^bytes=(\d{0,15})-(\d{0,15})$/);
  if (!match || (!match[1] && !match[2]) || (match[1] && match[2] && Number(match[2]) < Number(match[1])) || (!match[1] && Number(match[2]) === 0)) throw new DomainError("MEDIA_RANGE_INVALID", "播放进度请求无效。", 416);
  return range;
}
export function mediaChunkRange(range: string | null) {
  mediaRange(range);
  // Closed ranges are exact DASH segments/indexes. Returning only their prefix
  // makes the decoder request/retry the same incomplete segment indefinitely.
  const match = range?.match(/^bytes=(\d+)-$/);
  if (!match) return range;
  const start = Number(match[1]), limit = start + 8 * 1024 * 1024 - 1;
  return "bytes=" + start + "-" + limit;
}
async function openStream(input: string, platform: string, range: string | null, signal: AbortSignal, redirects = 0): Promise<Response> {
  const url = mediaUrl(input);
  signal.throwIfAborted();
  const dnsSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const addresses = await new Promise<{ address: string; family: number }[]>((resolve, reject) => {
    const abort = () => reject(new DomainError("MEDIA_TIMEOUT", "视频源连接超时，请重试。", 504));
    dnsSignal.addEventListener("abort", abort, { once: true });
    if (dnsSignal.aborted) { abort(); dnsSignal.removeEventListener("abort", abort); return; }
    lookup(url.hostname, { all: true }).then(resolve, reject).finally(() => dnsSignal.removeEventListener("abort", abort));
  });
  if (!addresses.length || addresses.some(value => !isPublicIp(value.address))) throw new DomainError("MEDIA_URL_REJECTED", "视频流地址不可访问。", 502);
  const address = addresses.find(value => value.family === 4) || addresses[0];
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => { if (!settled) { settled = true; reject(error); } };
    const upstream = httpsRequest({ hostname: address.address, family: address.family, servername: url.hostname, path: url.pathname + url.search, agent, signal,
      headers: { Host: url.host, "User-Agent": ["x", "weibo"].includes(platform) ? "Mozilla/5.0" : "Mozilla/5.0 BiliDroid/8.59.0 (android; android)", Referer: platform === "weibo" ? "https://weibo.com/" : platform === "x" ? "https://x.com/" : platform === "douyin" ? "https://www.douyin.com/" : "https://www.bilibili.com/", "Accept-Encoding": "identity", ...(range ? { Range: range } : {}) },
    }, response => {
      clearTimeout(deadline);
      const status = response.statusCode || 502;
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        if (redirects >= 2) return fail(new DomainError("MEDIA_UNAVAILABLE", "视频流跳转异常，请重试。", 502));
        try { void openStream(new URL(response.headers.location, url).toString(), platform, range, signal, redirects + 1).then(resolve, reject); } catch (error) { fail(error as Error); }
        return;
      }
      if (![200, 206, 416].includes(status)) { response.resume(); return fail(new DomainError("MEDIA_UNAVAILABLE", "视频源暂时无法播放，请刷新播放地址重试。", 502)); }
      const headers = new Headers({ "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=120", Vary: "Cookie", "X-Content-Type-Options": "nosniff", "X-Accel-Buffering": "no" });
      for (const key of ["content-length", "content-range"]) { const value = response.headers[key]; if (typeof value === "string") headers.set(key, value); }
      settled = true;
      // Forward the first bytes immediately, including MP4/DASH closed ranges.
      // The outer resilient response retries missing bytes if the CDN disconnects.
      resolve(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, headers }));
    });
    const deadline = setTimeout(() => upstream.destroy(new DomainError("MEDIA_TIMEOUT", "视频源响应超时，请重试。", 504)), 12000);
    upstream.on("error", error => { clearTimeout(deadline); fail(error); });
    upstream.end();
  });
}
export async function streamMedia(urls: string[], platform: string, range: string | null, signal: AbortSignal) {
  // Browsers request the rest of an MP4 in one Range. Send bounded partial
  // responses so a flaky CDN cannot leave a minutes-long response truncated.
  range = mediaChunkRange(range);
  const candidates = [...new Set(urls)].slice(0, 3);
  if (candidates.length === 1) candidates.push(candidates[0]);
  for (let index = 0; index < candidates.length; index++) {
    try {
      const response = await openStream(candidates[index], platform, range, signal);
      return resilientMediaResponse(response, async (remaining, attempt, resumeSignal) => {
        // Retry the remaining bytes on another CDN before interrupting playback.
        let last: unknown;
        for (let offset = 0; offset < candidates.length; offset++) {
          try { return await openStream(candidates[(index + attempt + offset + 1) % candidates.length], platform, remaining, resumeSignal); }
          catch (error) { last = error; if (resumeSignal.aborted) throw error; }
        }
        throw last;
      }, signal);
    }
    catch (error) { if (signal.aborted || index === candidates.length - 1) throw new DomainError("MEDIA_UNAVAILABLE", error instanceof DomainError ? error.message : "视频片段读取中断，请重新加载。", 502); }
  }
  throw new DomainError("MEDIA_UNAVAILABLE", "没有可用的视频流，请重试。", 502);
}
