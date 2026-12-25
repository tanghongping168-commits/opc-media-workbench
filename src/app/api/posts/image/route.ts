import { z } from "zod";
import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { xPost } from "@/contracts/x";
import { weiboMediaUrl } from "@/server/adapters/weibo";
import { activeContentWhere } from "@/server/retention";
import { safeFetch } from "@/server/extraction/safe-fetch";
import { DomainError } from "@/server/errors";
export const GET = endpoint(async (request, ownerId) => {
  const params = new URL(request.url).searchParams;
  const itemId = z.string().min(1).max(128).parse(params.get("itemId"));
  const mediaId = z.string().min(1).max(128).parse(params.get("mediaId"));
  const item = await db.contentItem.findFirst({ where: { id: itemId, ownerId, platform: "weibo", type: "post", ...activeContentWhere() }, select: { metrics: true } });
  const parsed = xPost.safeParse((item?.metrics as { post?: unknown } | null)?.post);
  if (!parsed.success) throw new DomainError("NOT_FOUND", "图片不存在。", 404);
  const media = [...parsed.data.media, ...(parsed.data.quote?.media || [])].find(media => media.id === mediaId);
  const url = weiboMediaUrl(params.get("poster") === "1" ? media?.poster : media?.kind === "photo" ? media.url : null);
  if (!url) throw new DomainError("NOT_FOUND", "图片不存在。", 404);
  // A stored, owner-scoped image only; never forward cookies to a media CDN.
  const response = await safeFetch(url, { signal: request.signal, redirects: 4, maxBytes: 12_000_000, headers: { Referer: "https://weibo.com/", "User-Agent": "Mozilla/5.0", Accept: "image/*" } });
  const type = response.contentType.split(";")[0];
  if (!["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"].includes(type)) throw new DomainError("IMAGE_UNAVAILABLE", "图片源暂不可用。", 502);
  return new Response(new Uint8Array(response.bytes), { headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600", Vary: "Cookie", "X-Content-Type-Options": "nosniff" } });
});
