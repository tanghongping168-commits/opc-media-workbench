import { z } from "zod";
import { safeFetch } from "./extraction/safe-fetch";
import { bilibiliSession } from "./bilibili-session";
import { publicWbiQuery } from "./bilibili-wbi";
import { transcriptSegments } from "@/contracts/transcript";
import { rankBiliSubtitles } from "./vendor/bilinote-subtitles";

// Subtitles are optional: absent, login-only or unavailable tracks fall back to ASR.
export async function readVideoSubtitles(ownerId: string, bvid: string, signal: AbortSignal) {
  const { cookie } = await bilibiliSession(ownerId);
  const headers = { "User-Agent": "Mozilla/5.0", Referer: "https://www.bilibili.com/", ...(cookie ? { Cookie: cookie } : {}) };
  const get = async (path: string) => {
    const result = await safeFetch("https://api.bilibili.com" + path, { headers, signal, maxBytes: 2_000_000, timeoutMs: 10000 });
    if (new URL(result.finalUrl).hostname !== "api.bilibili.com") throw Error("Unexpected subtitle redirect");
    const raw = z.object({ code: z.literal(0), data: z.unknown() }).parse(JSON.parse(result.text));
    return raw.data;
  };
  const pages = z.array(z.object({ cid: z.number().int().positive() })).min(1).parse(await get("/x/player/pagelist?bvid=" + bvid));
  const query = await publicWbiQuery({ bvid, cid: String(pages[0].cid) });
  const info = z.object({ subtitle: z.object({ subtitles: z.array(z.object({ lan: z.string(), subtitle_url: z.string(), ai_type: z.number().optional() })) }).optional() }).parse(await get("/x/player/wbi/v2?" + query));
  const tracks = rankBiliSubtitles(info.subtitle?.subtitles ?? []);
  for (const track of tracks) {
    // Avoid silently returning an unrelated translation as the original speech.
    if (!/^(ai-)?(zh|en|ja|ko)(-|$)/.test(track.lan)) continue;
    try {
      const url = new URL(track.subtitle_url.startsWith("//") ? "https:" + track.subtitle_url : track.subtitle_url);
      if (url.protocol !== "https:" || !/(^|\.)hdslb\.com$/.test(url.hostname) || url.username || url.password || url.port) continue;
      const result = await safeFetch(url.toString(), { headers: { "User-Agent": headers["User-Agent"], Referer: headers.Referer }, signal, maxBytes: 5_000_000, timeoutMs: 10000 });
      if (!/(^|\.)hdslb\.com$/.test(new URL(result.finalUrl).hostname)) continue;
      const raw = z.object({ body: z.array(z.object({ from: z.number(), to: z.number(), content: z.string() })).max(50000) }).parse(JSON.parse(result.text));
      const segments = transcriptSegments.parse(raw.body.filter(row => row.content.trim()).map(row => ({ start: row.from, end: row.to, text: row.content }))).sort((a, b) => a.start - b.start);
      return { segments, language: track.lan, method: "platform-subtitle" };
    } catch { signal.throwIfAborted(); }
  }
  return null;
}
