import { db } from "./db";
import { readYoutubePage } from "./adapters/youtube";
import { readYoutubeCursor } from "@/contracts/youtube";
import { daysAgo } from "@/contracts/retention";
import { assertLease, enqueueInTransaction, finish, type JobPayload } from "./jobs";
import { ingest } from "./ingest";
import { lockOwner } from "./services/common";
import { DomainError } from "./errors";

export async function syncYoutube(job: { id: string; ownerId: string; fencingToken: number; payload: unknown }, signal: AbortSignal) {
  const sourceId = (job.payload as JobPayload).sourceId;
  const source = await db.source.findFirst({ where: { id: sourceId, ownerId: job.ownerId, type: "youtube", status: "active" } });
  if (!source) throw new DomainError("SOURCE_NOT_ACTIVE", "YouTube 订阅已暂停或不存在。", 409);
  const before = readYoutubeCursor(source.cursor);
  const section = before.sections[before.sectionIndex];
  const page = await readYoutubePage(before, source.name, signal);
  signal.throwIfAborted();
  await db.$transaction(async tx => {
    await assertLease(tx, job.id, job.fencingToken);
    await lockOwner(tx, job.ownerId, "collection");
    const live = await tx.source.findFirst({ where: { id: source.id, ownerId: job.ownerId, status: "active", type: "youtube" } });
    if (!live) throw new DomainError("SOURCE_NOT_ACTIVE", "YouTube 订阅已暂停，本页未保存。", 409);
    const current = readYoutubeCursor(live.cursor);
    if (current.generation !== before.generation) throw new DomainError("SOURCE_CHANGED", "订阅设置或进度已更新，过期结果已忽略。", 409);
    const result = await ingest(tx, job.ownerId, source.id, page.items);
    if (result.counts.invalid || result.counts.quota_skipped) throw new DomainError("YOUTUBE_INGEST_INCOMPLETE", "本页未完整保存，进度未前移。", 500);
    // Each tab is newest first, with an independent continuation and catch-up
    // boundary. Finishing videos must not skip a newly selected streams tab.
    const outsideRange = page.items.length > 0 && page.items.every(item => item.publishedAt && item.publishedAt < daysAgo(live.historyDays));
    const caughtUp = current.completedSections.includes(section) && page.items.length > 0 && result.counts.duplicate + result.counts.outside_window === page.items.length;
    const sectionComplete = !page.hasNext || outsideRange || caughtUp;
    const complete = sectionComplete && before.sectionIndex === before.sections.length - 1;
    if (!sectionComplete && page.nextToken && current.recentTokens.includes(page.nextToken)) throw new DomainError("YOUTUBE_CURSOR_STALLED", "YouTube 分页循环，进度已保留。", 502);
    const imported = await tx.contentItem.count({ where: { ownerId: job.ownerId, platform: "youtube", type: "video", deletedAt: null, expiredAt: null, sources: { some: { sourceId: source.id } } } });
    const cursor = { ...current, imported, clientVersion: page.clientVersion, visitorData: page.visitorData, nextToken: sectionComplete ? null : page.nextToken, sectionIndex: complete ? 0 : sectionComplete ? before.sectionIndex + 1 : before.sectionIndex, completedSections: sectionComplete ? [...new Set([...current.completedSections, section])] : current.completedSections, pages: before.nextToken || before.sectionIndex ? current.pages + 1 : 1, generation: current.generation + 1, recentTokens: sectionComplete ? [] : [...current.recentTokens, page.nextToken!].slice(-64), historyComplete: current.historyComplete || complete, lastFullSyncAt: complete ? new Date().toISOString() : current.lastFullSyncAt };
    await tx.source.update({ where: { id: source.id }, data: { cursor, health: complete ? "ready" : "syncing", lastAttemptAt: new Date(), lastError: null, ...(complete ? { lastSuccessAt: new Date(), nextCheckAt: new Date(Date.now() + live.intervalMin * 60000) } : {}) } });
    await tx.collectionRun.create({ data: { ownerId: job.ownerId, jobRunId: job.id, ...result } });
    await finish(tx, job.id, job.fencingToken, { counts: result.counts, imported, section, sectionComplete, historyComplete: cursor.historyComplete, hasMore: !complete });
    if (!complete) {
      const child = await enqueueInTransaction(tx, job.ownerId, "source.sync", { sourceId: source.id }, "youtube-next:" + job.id);
      await tx.jobRun.update({ where: { id: child.id }, data: { nextAttemptAt: new Date(Date.now() + 4000) } });
    }
  }, { timeout: 30000 });
}
