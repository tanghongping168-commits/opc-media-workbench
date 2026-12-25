import type { NormalizedItem } from "@/contracts/sources";
import { canonicalUrl } from "./domain/url";
import type { Tx } from "./jobs";
import { DomainError } from "./errors";
import { daysAgo } from "@/contracts/retention";
export async function ingest(
  tx: Tx,
  ownerId: string,
  sourceId: string,
  input: NormalizedItem[],
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ownerId + ":collection"}))`;
  const source = await tx.source.findFirst({
      where: { id: sourceId, ownerId, status: "active" },
    });
  if (!source)
    throw new DomainError("SOURCE_NOT_ACTIVE", "订阅已暂停或不存在。", 409);
  const counts = {
    discovered: input.length,
    inserted: 0,
    duplicate: 0,
    invalid: 0,
    quota_skipped: 0,
    outside_window: 0,
  };
  const results: { title: string; url: string; status: string }[] = [];
  for (const item of input) {
    let url: string;
    try {
      url = canonicalUrl(item.originalUrl);
    } catch {
      counts.invalid++;
      continue;
    }
    const existing = await tx.contentItem.findFirst({
      where: {
        ownerId,
        OR: [
          { canonicalUrl: url },
          ...(item.externalId
            ? [{ platform: item.platform, externalId: item.externalId }]
            : []),
        ],
      },
      include: { state: { select: { saved: true } } },
    });
    if (item.publishedAt && item.publishedAt < daysAgo(source.historyDays) && !existing?.state?.saved) {
      counts.outside_window++;
      results.push({ title: item.title, url, status: "outside_window" });
      continue;
    }
    if (existing) {
      await tx.itemSource.upsert({
        where: { itemId_sourceId: { itemId: existing.id, sourceId } },
        create: { itemId: existing.id, sourceId },
        update: { lastObservedAt: new Date() },
      });
      await tx.contentItem.update({
        where: { id: existing.id },
        data: {
          lastObservedAt: new Date(),
          expiredAt: null,
          ...(item.type === "video"
            ? {
                deletedAt: null,
                type: "video",
                platform: item.platform,
                externalId: item.externalId,
                title: item.title,
                author: item.author,
                coverUrl: item.coverUrl,
                metrics: item.metrics,
                publishedAt: item.publishedAt,
                textStatus: "metadata_only",
              }
            : {}),
        },
      });
      counts.duplicate++;
      results.push({ title: item.title, url, status: "duplicate" });
      continue;
    }
    await tx.contentItem.create({
      data: {
        ownerId,
        platform: item.platform,
        externalId: item.externalId,
        canonicalUrl: url,
        originalUrl: item.originalUrl,
        title: item.title,
        description: item.description,
        author: item.author,
        publishedAt: item.publishedAt,
        metrics: item.metrics,
        type: item.type ?? "article",
        coverUrl: item.coverUrl,
        ...(item.type === "video" ? { textStatus: "metadata_only" } : {}),
        tags: [],
        state: { create: { ownerId } },
        sources: { create: { sourceId } },
      },
    });
    counts.inserted++;
    results.push({ title: item.title, url, status: "inserted" });
  }
  return { counts, results };
}
