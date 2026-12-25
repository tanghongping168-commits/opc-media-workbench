import { z } from "zod";
import type { DashTrack, UpstreamPlayback } from "@/contracts/playback";
import { safeFetch } from "./extraction/safe-fetch";
import { mediaUrl } from "./media-stream";
import { DomainError } from "./errors";

const headers = { Accept: "application/json", "User-Agent": "Mozilla/5.0 BiliDroid/8.59.0 (android; android)", Referer: "https://www.bilibili.com/" };
async function biliRequest(path: string, signal: AbortSignal, cookie = "") {
  const response = await safeFetch("https://api.bilibili.com" + path, { headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) }, maxBytes: 1_000_000, timeoutMs: 10000, signal });
  const raw = z.object({ code: z.number(), data: z.unknown().optional() }).safeParse(JSON.parse(response.text));
  if (!raw.success || raw.data.code !== 0) throw new DomainError("PLAYBACK_UNAVAILABLE", "平台没有返回可播放的视频流，请稍后重试。", 502);
  return raw.data.data;
}
const dimensions = z.object({ width: z.number().positive(), height: z.number().positive(), rotate: z.number().optional() });
const qualityNames: Record<number, string> = { 16: "360P", 32: "480P", 64: "720P", 80: "1080P", 112: "1080P 高码率", 120: "4K", 125: "HDR", 126: "杜比视界", 127: "8K" };
export function parseBiliPlayback(raw: unknown, width: number, height: number): UpstreamPlayback {
  const data = z.object({ quality: z.number().int().positive(), timelength: z.number().positive(), format: z.string(), accept_quality: z.array(z.number()).optional(), durl: z.array(z.object({ url: z.string(), backup_url: z.array(z.string()).nullable().optional() })).length(1) }).parse(raw);
  if (!data.format.startsWith("mp4")) throw new DomainError("PLAYBACK_FORMAT_UNSUPPORTED", "平台当前没有提供可直接播放的 MP4 视频流。", 502);
  const urls = [data.durl[0].url, ...(data.durl[0].backup_url || [])].map(value => mediaUrl(value).toString());
  urls.sort((a, b) => Number(new URL(a).hostname.endsWith("akamaized.net")) - Number(new URL(b).hostname.endsWith("akamaized.net")));
  const qualities = [...new Set([data.quality, ...(data.accept_quality || []).filter(q => q <= data.quality)])].sort((a, b) => b - a).map(q => ({ id: String(q), label: qualityNames[q] || String(q) }));
  return { urls, quality: String(data.quality), label: qualityNames[data.quality] || String(data.quality), width, height, duration: data.timelength / 1000, qualities };
}
const cidCache = new Map<string, { cid: number; width: number; height: number; expires: number }>();
export function parseBiliDash(raw: unknown, quality = "best"): UpstreamPlayback {
  const data = z.object({ timelength: z.number().positive(), is_drm: z.boolean().optional(), dash: z.object({ video: z.array(z.unknown()), audio: z.array(z.unknown()) }) }).parse(raw);
  if (data.is_drm) throw new DomainError("PLAYBACK_RESTRICTED", "该视频使用了受保护的视频流，无法在本站播放。", 403);
  function tracks(rows: unknown[], audio: boolean): DashTrack[] {
    return rows.flatMap(row => {
      const parsed = z.object({ id: z.number().int(), bandwidth: z.number().positive(), codecs: z.string(), baseUrl: z.string().optional(), base_url: z.string().optional(), backupUrl: z.array(z.string()).nullable().optional(), backup_url: z.array(z.string()).nullable().optional(), width: z.number().optional(), height: z.number().optional(), SegmentBase: z.object({ Initialization: z.string(), indexRange: z.string() }).optional(), segment_base: z.object({ initialization: z.string(), index_range: z.string() }).optional() }).safeParse(row);
      if (!parsed.success) return [];
      const t = parsed.data, initialization = t.SegmentBase?.Initialization || t.segment_base?.initialization, indexRange = t.SegmentBase?.indexRange || t.segment_base?.index_range;
      if (!(audio ? t.codecs.startsWith("mp4a.") : t.codecs.startsWith("avc1.")) || !initialization || !indexRange || !/^\d+-\d+$/.test(initialization) || !/^\d+-\d+$/.test(indexRange)) return [];
      const urls = [t.baseUrl || t.base_url || "", ...(t.backupUrl || t.backup_url || [])].flatMap(url => { try { return [mediaUrl(url).toString()]; } catch { return []; } });
      return urls.length ? [{ id: (audio ? "a" : "v") + t.id, urls, bandwidth: t.bandwidth, codecs: t.codecs, width: t.width, height: t.height, initialization, indexRange }] : [];
    });
  }
  const unique = new Map<string, DashTrack>();
  for (const track of tracks(data.dash.video, false).sort((a, b) => b.bandwidth - a.bandwidth)) if (!unique.has(track.id)) unique.set(track.id, track);
  const videos = [...unique.values()].sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)));
  const audio = tracks(data.dash.audio, true).sort((a, b) => b.bandwidth - a.bandwidth).slice(0, 1);
  const selected = videos.find(track => track.id === "v" + quality) || videos[0];
  if (!selected || !audio.length) throw new DomainError("PLAYBACK_UNAVAILABLE", "没有适合当前播放器的音视频流。", 502);
  return { type: "dash", urls: [], dash: { video: videos, audio }, quality: selected.id.slice(1), label: qualityNames[Number(selected.id.slice(1))] || selected.height + "P", width: selected.width || 1920, height: selected.height || 1080, duration: data.timelength / 1000, qualities: videos.map(track => ({ id: track.id.slice(1), label: qualityNames[Number(track.id.slice(1))] || track.height + "P" })) };
}
export async function readBiliPlayback(bvid: string, quality: string, signal: AbortSignal, cookie = "") {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) throw new DomainError("PLAYBACK_INVALID", "视频标识无效。");
  let page = cidCache.get(bvid);
  if (!page || page.expires < Date.now()) {
    const pages = z.array(z.object({ cid: z.number().int().positive(), dimension: dimensions })).min(1).parse(await biliRequest("/x/player/pagelist?bvid=" + bvid, signal));
    const dim = pages[0].dimension;
    page = { cid: pages[0].cid, width: dim.rotate === 1 ? dim.height : dim.width, height: dim.rotate === 1 ? dim.width : dim.height, expires: Date.now() + 1800000 };
    if (cidCache.size > 256) cidCache.delete(cidCache.keys().next().value!);
    cidCache.set(bvid, page);
  }
  const qn = quality === "best" ? "127" : quality;
  if (!/^\d{1,3}$/.test(qn)) throw new DomainError("PLAYBACK_INVALID", "清晰度无效。");
  const base = "/x/player/playurl?bvid=" + bvid + "&cid=" + page.cid + "&qn=" + qn;
  const responses = await Promise.allSettled([
    biliRequest(base + "&fnval=0&platform=html5&high_quality=1", signal, cookie).then(raw => parseBiliPlayback(raw, page!.width, page!.height)),
    biliRequest(base + "&fnval=4048&fourk=1", signal, cookie).then(raw => parseBiliDash(raw, quality)),
  ]);
  const available = responses.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  if (!available.length) { const error = responses[0]; throw error.status === "rejected" ? error.reason : new DomainError("PLAYBACK_UNAVAILABLE", "没有可用的视频流。", 502); }
  const selected = available.sort((a, b) => Number(b.quality) - Number(a.quality))[0];
  selected.qualities = [...new Map(available.flatMap(source => source.qualities).map(q => [q.id, q])).values()].sort((a, b) => Number(b.id) - Number(a.id));
  return selected;
}

export function parseDouyinPlayback(raw: unknown, externalId: string, quality: string): UpstreamPlayback {
  const address = z.object({ url_list: z.array(z.string()).min(1), width: z.number().positive().optional(), height: z.number().positive().optional() });
  const result = z.object({ status_code: z.literal(0), aweme_detail: z.object({ aweme_id: z.string(), video: z.object({ width: z.number().positive(), height: z.number().positive(), duration: z.number().positive(), play_addr: address, bit_rate: z.array(z.object({ play_addr: address, bit_rate: z.number().optional() })).optional() }) }) }).parse(raw);
  if (result.aweme_detail.aweme_id !== externalId) throw new DomainError("PLAYBACK_INVALID", "平台返回了其他视频，已停止播放。", 502);
  const video = result.aweme_detail.video;
  const candidates = [video.play_addr, ...(video.bit_rate || []).map(value => value.play_addr)].map(value => ({ width: value.width || video.width, height: value.height || video.height, urls: value.url_list.filter(url => { try { mediaUrl(url); return true; } catch { return false; } }).map(url => mediaUrl(url).toString()) })).filter(value => value.urls.length).sort((a, b) => b.width * b.height - a.width * a.height);
  const unique = new Map<string, typeof candidates[number]>();
  for (const value of candidates) { const id = String(Math.min(value.width, value.height)); if (!unique.has(id)) unique.set(id, value); }
  const variants = [...unique.values()];
  const chosen = variants.find(value => String(Math.min(value.width, value.height)) === quality) || variants[0];
  if (!chosen) throw new DomainError("PLAYBACK_UNAVAILABLE", "抖音没有提供可直接播放的视频流，请连接抖音后重试。", 502);
  return { ...chosen, quality: String(Math.min(chosen.width, chosen.height)), label: Math.min(chosen.width, chosen.height) + "P", duration: video.duration / 1000, qualities: variants.map(value => ({ id: String(Math.min(value.width, value.height)), label: Math.min(value.width, value.height) + "P" })) };
}
