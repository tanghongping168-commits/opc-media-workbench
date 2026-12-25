import { db } from "./db";
import { readBilibiliPage } from "./adapters/bilibili";
import { biliCursor } from "@/contracts/bilibili";
import {
  assertLease,
  enqueueInTransaction,
  finish,
  type JobPayload,
} from "./jobs";
import { ingest } from "./ingest";
import { lockOwner } from "./services/common";
import { DomainError } from "./errors";

export async function syncBilibili(
  job: { id: string; ownerId: string; fencingToken: number; payload: unknown },
  signal: AbortSignal,
) {
  const sourceId = (job.payload as JobPayload).sourceId;
  const source = await db.source.findFirst({
    where: {
      id: sourceId,
      ownerId: job.ownerId,
      type: "bilibili",
      status: "active",
    },
  });
  if (!source)
    throw new DomainError(
      "SOURCE_NOT_ACTIVE",
      "UP 主订阅已暂停或不存在。",
      409,
    );
  const before = biliCursor.parse(source.cursor);
  const page = await readBilibiliPage(before.uid, before.afterAid, signal);
  signal.throwIfAborted();
  await db.$transaction(
    async (tx) => {
      await assertLease(tx, job.id, job.fencingToken);
      await lockOwner(tx, job.ownerId, "collection");
      const live = await tx.source.findFirst({
        where: { id: source.id, ownerId: job.ownerId, status: "active" },
      });
      if (!live)
        throw new DomainError(
          "SOURCE_NOT_ACTIVE",
          "UP 主订阅已暂停，本页未入库。",
          409,
        );
      const current = biliCursor.parse(live.cursor);
      if (current.generation !== before.generation)
        throw new DomainError(
          "SOURCE_CHANGED",
          "同步进度已经更新，本次过期结果已忽略。",
          409,
        );
      const result = await ingest(tx, job.ownerId, source.id, page.items);
      if (result.counts.invalid || result.counts.quota_skipped)
        throw new DomainError(
          "BILIBILI_INGEST_INCOMPLETE",
          "本页未完整保存，进度未前移。",
          500,
        );
      const imported = await tx.contentItem.count({
        where: {
          ownerId: job.ownerId,
          type: "video",
          platform: "bilibili",
          deletedAt: null,
          expiredAt: null,
          sources: { some: { sourceId: source.id } },
        },
      });
      // A short page is NOT an end marker. This API can return 19 entries with has_next=true.
      const caughtUp =
        before.historyComplete &&
        page.items.length > 0 &&
        result.counts.duplicate + result.counts.outside_window === page.items.length;
      const complete = !page.hasNext || caughtUp;
      if (
        !complete &&
        page.nextAid &&
        current.recentAids.includes(page.nextAid)
      )
        throw new DomainError(
          "BILIBILI_CURSOR_STALLED",
          "B站分页游标循环重复，进度未前移，请稍后重试。",
          502,
        );
      const cursor = {
        ...current,
        total: page.total,
        imported,
        pages: before.afterAid === null ? 1 : current.pages + 1,
        generation: current.generation + 1,
        afterAid: complete ? null : page.nextAid,
        recentAids: complete
          ? []
          : [...current.recentAids, page.nextAid!].slice(-64),
        historyComplete: current.historyComplete || !page.hasNext,
        lastFullSyncAt: !page.hasNext
          ? new Date().toISOString()
          : current.lastFullSyncAt,
      };
      await tx.source.update({
        where: { id: source.id },
        data: {
          cursor,
          health: complete ? "ready" : "syncing",
          lastAttemptAt: new Date(),
          lastError: null,
          ...(complete
            ? {
                lastSuccessAt: new Date(),
                nextCheckAt: new Date(Date.now() + live.intervalMin * 60000),
              }
            : {}),
        },
      });
      await tx.collectionRun.create({
        data: { ownerId: job.ownerId, jobRunId: job.id, ...result },
      });
      await finish(tx, job.id, job.fencingToken, {
        counts: result.counts,
        imported,
        reportedTotal: page.total,
        historyComplete: cursor.historyComplete,
        hasMore: !complete,
      });
      if (!complete) {
        const child = await enqueueInTransaction(
          tx,
          job.ownerId,
          "source.sync",
          { sourceId: source.id },
          "bilibili-next:" + job.id,
        );
        await tx.jobRun.update({
          where: { id: child.id },
          data: { nextAttemptAt: new Date(Date.now() + 3500) },
        });
      }
    },
    { timeout: 30_000 },
  );
}
