import { db } from "./db";
import { readDouyinPage, closeDouyinSession } from "./douyin-browser";
import { douyinCursor } from "@/contracts/douyin";
import { assertLease, enqueueInTransaction, finish, type JobPayload } from "./jobs";
import { ingest } from "./ingest";
import { lockOwner } from "./services/common";
import { DomainError } from "./errors";

export async function syncDouyin(job: { id: string; ownerId: string; fencingToken: number; payload: unknown }, signal: AbortSignal) {
  const sourceId = (job.payload as JobPayload).sourceId;
  const source = await db.source.findFirst({ where: { id: sourceId, ownerId: job.ownerId, type: "douyin", status: "active" } });
  if (!source) throw new DomainError("SOURCE_NOT_ACTIVE", "抖音博主订阅已暂停或不存在。", 409);
  const before = douyinCursor.parse(source.cursor);
  const page = await readDouyinPage(job.ownerId, before.secUid, before.nextCursor, signal);
  signal.throwIfAborted();
  let complete = false;
  try {
    await db.$transaction(async tx => {
      await assertLease(tx, job.id, job.fencingToken);
      await lockOwner(tx, job.ownerId, "collection");
      const live = await tx.source.findFirst({ where: { id: source.id, ownerId: job.ownerId, status: "active", type: "douyin" } });
      if (!live) throw new DomainError("SOURCE_NOT_ACTIVE", "抖音订阅已暂停，本页未入库。", 409);
      const current = douyinCursor.parse(live.cursor);
      if (current.generation !== before.generation) throw new DomainError("SOURCE_CHANGED", "同步进度已更新，过期结果已忽略。", 409);
      const result = await ingest(tx, job.ownerId, source.id, page.items);
      if (result.counts.invalid || result.counts.quota_skipped) throw new DomainError("DOUYIN_INGEST_INCOMPLETE", "本页未完整保存，抖音同步进度未前移。", 500);
      const imported = await tx.contentItem.count({ where: { ownerId: job.ownerId, platform: "douyin", type: "video", deletedAt: null, expiredAt: null, sources: { some: { sourceId: source.id } } } });
      // Pinned works and ordering changes can put duplicates on page one. Only has_more=false proves the end.
      complete = !page.hasNext;
      if (!complete && current.recentCursors.includes(page.nextCursor)) throw new DomainError("DOUYIN_CURSOR_STALLED", "抖音分页游标循环，已停止并保留进度。", 502);
      const cursor = { ...current, imported, avatarUrl: page.avatarUrl ?? current.avatarUrl, nextCursor: complete ? "0" : page.nextCursor, pages: before.nextCursor === "0" ? 1 : current.pages + 1, generation: current.generation + 1, recentCursors: complete ? [] : [...current.recentCursors, page.nextCursor].slice(-64), historyComplete: current.historyComplete || complete, lastFullSyncAt: complete ? new Date().toISOString() : current.lastFullSyncAt };
      await tx.source.update({ where: { id: source.id }, data: { cursor, ...(live.name.startsWith("抖音博主 ") && page.name ? { name: page.name } : {}), health: complete ? "ready" : "syncing", lastAttemptAt: new Date(), lastError: null, ...(complete ? { lastSuccessAt: new Date(), nextCheckAt: new Date(Date.now() + live.intervalMin * 60000) } : {}) } });
      await tx.collectionRun.create({ data: { ownerId: job.ownerId, jobRunId: job.id, ...result } });
      await finish(tx, job.id, job.fencingToken, { counts: result.counts, imported, historyComplete: cursor.historyComplete, hasMore: !complete });
      if (!complete) {
        const child = await enqueueInTransaction(tx, job.ownerId, "source.sync", { sourceId: source.id }, "douyin-next:" + job.id);
        await tx.jobRun.update({ where: { id: child.id }, data: { nextAttemptAt: new Date(Date.now() + 4000) } });
      }
    }, { timeout: 30000 });
  } catch (error) { await closeDouyinSession(job.ownerId, before.secUid); throw error; }
  if (complete) await closeDouyinSession(job.ownerId, before.secUid);
}
