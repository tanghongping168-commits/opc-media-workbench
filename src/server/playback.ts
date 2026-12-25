import { randomUUID } from "node:crypto";
import { db } from "./db";
import { activeContentWhere } from "./retention";
import { DomainError } from "./errors";
import { readBiliPlayback, parseDouyinPlayback } from "./playback-sources";
import type { Playback, UpstreamPlayback } from "@/contracts/playback";
import { bilibiliSession } from "./bilibili-session";
import { videoPreview } from "./video-preview";

type Entry = { ownerId: string; itemId: string; platform: string; sessionVersion: string; requestedQuality: string; source: UpstreamPlayback; cacheUntil: number; expiresAt: number; token: string };
type PlaybackState = { entries: Map<string, Entry>; requests: Map<string, Promise<Entry>> };
const stateKey = Symbol.for("opc.native-playback.v1");
const globalState = globalThis as typeof globalThis & { [stateKey]?: PlaybackState };
const state = globalState[stateKey] ??= { entries: new Map(), requests: new Map() };
export async function playableItem(ownerId: string, id: string) {
  if (id.startsWith("preview-")) return videoPreview(ownerId, id);
  const item = await db.contentItem.findFirst({ where: { id, ownerId, type: "video", ...activeContentWhere(), platform: { in: ["bilibili", "douyin"] } } });
  if (!item?.externalId) throw new DomainError("NOT_FOUND", "视频不存在或已移除。", 404);
  return item;
}
export async function playback(ownerId: string, itemId: string, quality: string, fresh = false): Promise<Playback> {
  const item = await playableItem(ownerId, itemId);
  const session = item.platform === "bilibili" ? await bilibiliSession(ownerId) : { cookie: "", version: "douyin" };
  const key = ownerId + ":" + itemId + ":" + quality + ":" + session.version;
  let entry = fresh ? undefined : [...state.entries.values()].find(value => value.ownerId === ownerId && value.itemId === itemId && value.sessionVersion === session.version && value.cacheUntil > Date.now() && value.expiresAt > Date.now() + 30000 && (quality === "best" ? value.requestedQuality === "best" : value.source.quality === quality));
  if (!entry) {
    let pending = state.requests.get(key);
    if (!pending) {
      pending = (async () => {
        const signal = AbortSignal.timeout(item.platform === "douyin" ? 35000 : 22000);
        let source: UpstreamPlayback;
        try {
          if (item.platform === "bilibili") source = await readBiliPlayback(item.externalId!, quality, signal, session.cookie);
          else { const { readDouyinVideo } = await import("./douyin-browser"); source = parseDouyinPlayback(await readDouyinVideo(ownerId, item.externalId!, signal, fresh), item.externalId!, quality); }
        } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError("PLAYBACK_UNAVAILABLE", "平台返回的视频流无法识别，请重新加载。", 502); }
        const highest = [...state.entries.values()].find(value => value.ownerId === ownerId && value.itemId === itemId && value.sessionVersion === session.version && value.requestedQuality === "best" && value.expiresAt > Date.now());
        if (quality !== "best" && highest) source.qualities = highest.source.qualities;
        // Source lookup stays fresh every 8 minutes; an existing viewing session
        // must remain seekable for the full video rather than expiring mid-play.
        const now = Date.now(), cacheUntil = now + 480000;
        const urls = [...source.urls, ...(source.dash?.video || []).flatMap(track => track.urls), ...(source.dash?.audio || []).flatMap(track => track.urls)];
        const deadlines = urls.flatMap(value => {
          const deadline = Number(new URL(value).searchParams.get("deadline"));
          return Number.isFinite(deadline) && deadline * 1000 > now ? [deadline * 1000] : [];
        });
        const lifetime = Math.min(4 * 3600000, Math.max(3600000, (source.duration + 900) * 1000));
        const expiresAt = Math.min(now + lifetime, ...deadlines), token = randomUUID();
        for (const [token, cached] of state.entries) if (cached.expiresAt < Date.now()) state.entries.delete(token);
        if (state.entries.size >= 256) state.entries.delete(state.entries.keys().next().value!);
        const result = { ownerId, itemId, platform: item.platform, sessionVersion: session.version, requestedQuality: quality, source, cacheUntil, expiresAt, token };
        state.entries.set(token, result);
        return result;
      })().finally(() => state.requests.delete(key));
      state.requests.set(key, pending);
    }
    entry = await pending;
  }
  const { quality: actualQuality, label, width, height, duration, qualities } = entry.source;
  const view = { quality: actualQuality, label, width, height, duration, qualities };
  return { ...view, type: entry.source.type || "mp4", src: "/api/videos/" + itemId + (entry.source.type === "dash" ? "/manifest?token=" : "/stream?token=") + entry.token, expiresAt: entry.expiresAt };
}
export async function playbackStream(ownerId: string, itemId: string, token: string) {
  await playableItem(ownerId, itemId);
  const entry = state.entries.get(token);
  if (!entry || entry.ownerId !== ownerId || entry.itemId !== itemId) throw new DomainError("NOT_FOUND", "播放地址不存在，请重试。", 404);
  if (entry.expiresAt < Date.now()) throw new DomainError("PLAYBACK_EXPIRED", "播放地址已过期，请刷新播放地址。", 410);
  return entry;
}
