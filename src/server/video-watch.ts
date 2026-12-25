import { z } from "zod";
import { safeFetch } from "./extraction/safe-fetch";
import { DomainError } from "./errors";
import { playableItem } from "./playback";
import { parseComments, parseDanmaku, parseRelated, videoAid } from "./watch-parsers";
import { grantVideoPreview } from "./video-preview";
import { db } from "./db";
import { activeContentWhere } from "./retention";
import type { WatchVideo } from "@/contracts/watch";
import { publicWbiQuery } from "./bilibili-wbi";

const headers = { "User-Agent": "Mozilla/5.0", Referer: "https://www.bilibili.com/", Accept: "application/json, text/plain, */*" };
const cache = new Map<string, { until: number; value: unknown }>();
const pending = new Map<string, Promise<unknown>>();
async function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
  const hit = cache.get(key); if (hit && hit.until > Date.now()) return hit.value as T;
  const active = pending.get(key); if (active) return active as Promise<T>;
  const request = read().then(value => {
    if (cache.size >= 160) cache.delete(cache.keys().next().value!);
    cache.set(key, { until: Date.now() + 180000, value }); return value;
  }).finally(() => pending.delete(key));
  pending.set(key, request); return request;
}
async function upstream(path: string) {
  const result = await safeFetch("https://api.bilibili.com" + path, { headers, maxBytes: 3_000_000, timeoutMs: 12000 });
  if (new URL(result.finalUrl).hostname !== "api.bilibili.com") throw new DomainError("UPSTREAM_REDIRECT", "B站接口发生异常跳转。", 502);
  const data = z.object({ code: z.number(), message: z.string().optional(), data: z.unknown().optional() }).parse(JSON.parse(result.text));
  if (data.code !== 0) throw new DomainError("BILIBILI_UNAVAILABLE", data.code === -101 ? "B站要求登录后查看这部分内容。" : "B站暂未提供这部分内容（" + data.code + "），请稍后重试。", 502);
  return data.data;
}
async function pageInfo(bvid: string) {
  return cached("page:" + bvid, async () => z.array(z.object({ cid: z.number().int().positive(), duration: z.number().nonnegative(), part: z.string() })).min(1).parse(await upstream("/x/player/pagelist?bvid=" + bvid))[0]);
}
export async function videoWatch(ownerId: string, id: string, kind: "related" | "comments" | "danmaku" | "details", page: number, sort: "hot" | "latest", cursor = "0") {
  const item = await playableItem(ownerId, id);
  if (item.platform !== "bilibili") throw new DomainError("PLATFORM_UNSUPPORTED", "抖音暂不提供这部分内容，可以在原站查看。", 422);
  const bvid = item.externalId!;
  if (kind === "details") return cached("description:" + bvid, async () => ({ description: z.string().max(30000).parse(await upstream("/x/web-interface/archive/desc?bvid=" + bvid)) }));
  if (kind === "related") {
    const rows = await cached("related:" + bvid, async () => parseRelated(await upstream("/x/web-interface/archive/related?bvid=" + bvid)));
    const owned = await db.contentItem.findMany({ where: { ownerId, type: "video", platform: "bilibili", externalId: { in: rows.map(v => v.externalId) }, ...activeContentWhere() }, include: { state: true, sources: { include: { source: { select: { id: true, name: true, folder: true } } } } } });
    const byBvid = new Map(owned.map(v => [v.externalId, v]));
    return { items: [...new Map(rows.filter(v => v.externalId !== bvid).map(v => [v.externalId, v])).values()].map(v => {
      const stored = byBvid.get(v.externalId);
      if (!stored) return grantVideoPreview(ownerId, v);
      return { ...v, id: stored.id, state: stored.state ? { saved: stored.state.saved, later: stored.state.later, readState: stored.state.readState } : null, sources: stored.sources } satisfies WatchVideo;
    }) };
  }
  if (kind === "comments") return cached("comments:" + bvid + ":" + cursor + ":" + sort, async () => {
    let result;
    try {
      const query = await publicWbiQuery({ oid: videoAid(bvid), type: "1", mode: sort === "hot" ? "3" : "2", pagination_str: JSON.stringify({ offset: cursor === "0" ? "" : cursor }), web_location: "1315875" });
      result = parseComments(await upstream("/x/v2/reply/wbi/main?" + query), cursor === "0" ? 1 : 2);
    } catch (error) {
      if (sort !== "hot" || cursor !== "0") throw error;
      result = parseComments(await upstream("/x/v2/reply?type=1&oid=" + videoAid(bvid) + "&pn=1&ps=20&sort=2"), 1);
      result.hasMore = false; result.nextCursor = null; result.notice = "当前仅显示部分热门评论，可在 B站查看完整讨论。";
    }
    if (result.nextCursor === cursor) { result.hasMore = false; result.nextCursor = null; }
    return result;
  });
  const info = await pageInfo(bvid);
  if (page > Math.max(1, Math.ceil(info.duration / 360))) return { items: [], segment: page };
  return cached("dm:" + info.cid + ":" + page, async () => {
    const response = await safeFetch("https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=" + info.cid + "&segment_index=" + page, { headers, maxBytes: 2_000_000, timeoutMs: 12000 });
    if (new URL(response.finalUrl).hostname !== "api.bilibili.com") throw new DomainError("UPSTREAM_REDIRECT", "弹幕接口发生异常跳转。", 502);
    try { return { items: parseDanmaku(response.bytes), segment: page }; }
    catch { throw new DomainError("DANMAKU_UNAVAILABLE", "弹幕数据暂时无法解析，请稍后重试。", 502); }
  });
}
