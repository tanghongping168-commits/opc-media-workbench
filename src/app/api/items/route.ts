import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import { canonicalUrl } from "@/server/domain/url";
import { enqueueInTransaction } from "@/server/jobs";
import { input, lockOwner } from "@/server/services/common";
import { activeContentWhere } from "@/server/retention";
export const GET = endpoint(async (request, ownerId) => {
  const query = new URL(request.url).searchParams, q = query.get("q")?.slice(0, 120) || "", sourceId = query.get("sourceId"), tag = query.get("tag");
  const state = { archived: query.get("archived") === "true", ...(query.get("saved") === "true" ? { saved: true } : {}), ...(query.get("later") === "true" ? { later: true } : {}), ...(query.get("unread") === "true" ? { readState: "unread" } : {}) };
  return db.contentItem.findMany({ where: { ownerId, expiredAt: null, deletedAt: null, AND: [activeContentWhere()], ...(query.get("type") ? { type: z.enum(["article", "video"]).parse(query.get("type")) } : {}), OR: [{ state: { is: state } }, ...(Object.keys(state).length === 1 && !state.archived ? [{ state: { is: null } }] : [])], ...(sourceId ? { sources: { some: { sourceId } } } : {}), ...(tag ? { tags: { has: tag } } : {}), ...(q ? { AND: [activeContentWhere(), { OR: [{ title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }, { versions: { some: { text: { contains: q, mode: "insensitive" } } } }] }] } : {}) }, include: { state: true, sources: { include: { source: { select: { name: true } } } } }, orderBy: [{ collectedAt: "desc" }, { id: "desc" }], take: 100 });
});
export const POST = endpoint(async (request, ownerId) => {
  const data = await input(request, z.object({ url: z.url().max(2048), title: z.string().trim().max(500).optional(), library: z.boolean().optional() }));
  const url = canonicalUrl(data.url);
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    let item = await tx.contentItem.upsert({ where: { ownerId_canonicalUrl: { ownerId, canonicalUrl: url } }, create: { ownerId, canonicalUrl: url, originalUrl: data.url, title: data.title || new URL(url).hostname, platform: new URL(url).hostname, tags: [], state: { create: { ownerId, saved: true } } }, update: { deletedAt: null, expiredAt: null, state: { upsert: { create: { ownerId, saved: true }, update: { saved: true } } } } });
    if (data.library && !item.libraryAt) item = await tx.contentItem.update({ where: { id: item.id }, data: { libraryAt: new Date() } });
    if (item.type === "article" && item.textStatus !== "available") {
      await enqueueInTransaction(tx, ownerId, "content.extract", { itemId: item.id }, request.headers.get("idempotency-key") || undefined);
    }
    return item;
  });
});


