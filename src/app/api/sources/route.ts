import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { sourceInput, rssCapabilities } from "@/contracts/sources";
import { canonicalUrl } from "@/server/domain/url";
import { enqueue } from "@/server/jobs";
import { activeContentWhere } from "@/server/retention";
export const GET = endpoint(async (_, ownerId) => {
  const sources = await db.source.findMany({ where: { ownerId }, orderBy: { createdAt: "desc" }, include: { _count: { select: { items: { where: { item: { ownerId, ...activeContentWhere(), type: "video" } } } } } } });
  const jobs = await db.jobRun.findMany({ where: { ownerId, type: "source.sync", status: { in: ["queued", "running"] } }, select: { id: true, status: true, payload: true } });
  return sources.map(({ _count, ...source }) => ({ ...source, videoCount: _count.items, activeJob: jobs.find(job => (job.payload as { sourceId?: string }).sourceId === source.id) ?? null }));
});
export const POST = endpoint(async (request, ownerId) => { const input = sourceInput.parse(await request.json()); const source = await db.source.upsert({ where: { ownerId_url: { ownerId, url: canonicalUrl(input.url) } }, create: { ...input, url: canonicalUrl(input.url), ownerId, capabilities: rssCapabilities }, update: {} }); if (source.type === "rss") await enqueue(ownerId, "source.sync", { sourceId: source.id }); return source; });

