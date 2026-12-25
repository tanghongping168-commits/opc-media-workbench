import { z } from "zod";
import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { xPost } from "@/contracts/x";
import { readXCursor } from "@/server/x-reader";
import { weiboMediaUrl } from "@/server/adapters/weibo";
import { activeContentWhere } from "@/server/retention";
import { safeFetch } from "@/server/extraction/safe-fetch";
import { DomainError } from "@/server/errors";
export const GET = endpoint(async (request, ownerId) => {
  const params = new URL(request.url).searchParams;
  const input = z.object({ sourceId: z.string().min(1).max(128).optional(), itemId: z.string().min(1).max(128).optional() }).refine(value => !!value.sourceId !== !!value.itemId).parse(Object.fromEntries(["sourceId", "itemId"].flatMap(key => params.has(key) ? [[key, params.get(key)]] : [])));
  let url: string | null = null;
  if (input.sourceId) {
    const source = await db.source.findFirst({ where: { id: input.sourceId, ownerId, type: "weibo", status: { in: ["active", "paused"] } }, select: { cursor: true } });
    if (source) url = weiboMediaUrl(readXCursor(source.cursor).avatarUrl);
  } else {
    const item = await db.contentItem.findFirst({ where: { id: input.itemId, ownerId, platform: "weibo", type: "post", ...activeContentWhere() }, select: { metrics: true } });
    const parsed = xPost.safeParse((item?.metrics as { post?: unknown } | null)?.post);
    if (parsed.success) url = weiboMediaUrl(params.get("quoted") === "1" ? parsed.data.quote?.avatarUrl : parsed.data.avatarUrl);
  }
  if (!url) throw new DomainError("NOT_FOUND", "头像不存在。", 404);
  const response = await safeFetch(url, { signal: request.signal, redirects: 4, maxBytes: 2_000_000, headers: { Referer: "https://weibo.com/", "User-Agent": "Mozilla/5.0", Accept: "image/*" } });
  const type = response.contentType.split(";")[0];
  if (!["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"].includes(type)) throw new DomainError("IMAGE_UNAVAILABLE", "头像暂不可用。", 502);
  return new Response(new Uint8Array(response.bytes), { headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600", Vary: "Cookie", "X-Content-Type-Options": "nosniff" } });
});
