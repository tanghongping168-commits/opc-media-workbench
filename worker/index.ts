import "dotenv/config";
import { fromPrisma, PgBoss } from "pg-boss";
import { Prisma } from "../src/generated/prisma/client";
import { db } from "../src/server/db";
import {
  enqueue,
  assertLease,
  finish,
  retireRemovedJobs,
  readerJobTypes,
  type JobPayload,
} from "../src/server/jobs";
import { syncSource } from "../src/server/collection-worker";
import { extractArticle } from "../src/server/extraction/article";
import { DomainError } from "../src/server/errors";
import { expireUnsavedContent, activeContentWhere } from "../src/server/retention";
import { extractVideoTranscript } from "../src/server/transcription-worker";
import { writeWorkerHeartbeat } from "../src/server/worker-heartbeat";
const boss = new PgBoss({
  connectionString: process.env.DATABASE_URL!,
  schema: "pgboss",
});
boss.on("error", () => console.error("Queue unavailable; will retry."));
await boss.start();
const collectQueue = "opc-jobs", transcriptQueue = "opc-transcripts";
await boss.createQueue(collectQueue, { retryLimit: 0, expireInSeconds: 180 });
await boss.createQueue(transcriptQueue, { retryLimit: 0, expireInSeconds: 14400 });
let stopping = false,
  ticking = false;
let lastRetentionSweep = 0;
let lastOutboxSweep = 0;
let lastHeartbeatWrite = 0;

async function recoverUnclaimedJobs(now: Date) {
  // The broker can lose an already fetched message before its handler claims JobRun.
  // Recover only expired deliveries with no live broker message, including older outbox rows.
  await db.$executeRaw`
    WITH missing AS (
      SELECT o.id FROM "JobOutbox" o JOIN "JobRun" r ON r.id = o."jobRunId"
      WHERE o."deliveredAt" < ${new Date(now.getTime() - 60_000)}
        AND r.status = 'queued' AND r."cancelRequestedAt" IS NULL
        AND r."nextAttemptAt" <= ${now} AND r.type IN (${Prisma.join(readerJobTypes)})
        AND NOT EXISTS (
          SELECT 1 FROM pgboss.job j
          WHERE j.name = CASE WHEN r.type = 'video.transcribe' THEN ${transcriptQueue} ELSE ${collectQueue} END
            AND j.state IN ('created', 'retry', 'active') AND j.data->>'jobRunId' = r.id
        )
      ORDER BY o."deliveredAt" ASC LIMIT 20 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE "JobOutbox" o SET "deliveredAt" = NULL FROM missing WHERE o.id = missing.id
  `;
}

async function dispatch() {
  if (ticking || stopping) return;
  ticking = true;
  try {
    await retireRemovedJobs();
    if (Date.now() - lastRetentionSweep >= 3_600_000) {
      await expireUnsavedContent();
      lastRetentionSweep = Date.now();
    }
    const now = new Date();
    if (now.getTime() - lastOutboxSweep >= 60_000) {
      await recoverUnclaimedJobs(now);
      lastOutboxSweep = now.getTime();
    }
    const deliverable = { deliveredAt: null, jobRun: {
      status: "queued", cancelRequestedAt: null, type: { in: [...readerJobTypes] }, nextAttemptAt: { lte: now },
    } } satisfies Prisma.JobOutboxWhereInput;
    const outboxes = await db.jobOutbox.findMany({
      where: deliverable,
      select: { id: true, jobRunId: true, jobRun: { select: { type: true } } },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    for (const box of outboxes) {
      await db.$transaction(async tx => {
        const stamped = await tx.jobOutbox.updateMany({ where: { ...deliverable, id: box.id }, data: { deliveredAt: now } });
        if (!stamped.count) return;
        const queue = box.jobRun.type === "video.transcribe" ? transcriptQueue : collectQueue;
        // The queue message and outbox acknowledgement become visible together.
        const messageId = await boss.send(queue, { jobRunId: box.jobRunId }, { db: fromPrisma(tx) });
        if (!messageId) throw Error("Queue did not accept the job.");
      });
    }
    const lost = await db.jobRun.findMany({
      where: {
        status: "running",
        type: { in: [...readerJobTypes] },
        leaseExpiresAt: { lt: new Date() },
      },
      take: 20,
    });
    for (const job of lost)
      await db.$transaction(async (tx) => {
        const status = job.cancelRequestedAt
          ? "cancelled"
          : job.attempts >= job.maxAttempts
            ? "failed"
            : "queued";
        const changed = await tx.jobRun.updateMany({
          where: {
            id: job.id,
            status: "running",
            cancelRequestedAt: job.cancelRequestedAt,
            fencingToken: job.fencingToken,
            leaseExpiresAt: { lt: new Date() },
          },
          data: {
            status,
            phase: status,
            leaseExpiresAt: null,
            nextAttemptAt: new Date(),
            errorCode: "WORKER_LOST",
            errorMessage: "后台执行中断。",
            finishedAt: status === "queued" ? null : now,
          },
        });
        if (!changed.count) return;
        await tx.jobAttempt.updateMany({ where: { jobRunId: job.id, number: job.attempts, finishedAt: null }, data: { finishedAt: now, error: "WORKER_LOST" } });
        if (status === "queued")
          await tx.jobOutbox.update({
            where: { jobRunId: job.id },
            data: { deliveredAt: null },
          });
      });
    const due = await db.source.findMany({
      where: {
        status: "active",
        type: { in: ["rss", "bilibili", "douyin", "youtube", "x", "weibo"] },
        nextCheckAt: { lte: new Date() },
      },
      take: 10,
    });
    for (const source of due) {
      await enqueue(
        source.ownerId,
        "source.sync",
        { sourceId: source.id },
        "schedule:" + source.id + ":" + Math.floor(Date.now() / 60000),
      );
      await db.source.update({
        where: { id: source.id },
        data: {
          nextCheckAt: new Date(Date.now() + source.intervalMin * 60000),
        },
      });
    }
    if (Date.now() - lastHeartbeatWrite >= 15_000) {
      lastHeartbeatWrite = Date.now();
      await writeWorkerHeartbeat().catch(() => console.error("Unable to write the worker health marker."));
    }
  } catch {
    console.error("Dispatcher could not complete; will retry.");
  } finally {
    ticking = false;
  }
}
await retireRemovedJobs();
const processJobs = async (messages: { data: { jobRunId: string } }[]) => {
    for (const message of messages) {
      const job = await db.$transaction(async (tx) => {
        const changed = await tx.jobRun.updateMany({
          where: {
            id: message.data.jobRunId,
            type: { in: [...readerJobTypes] },
            status: "queued",
            cancelRequestedAt: null,
            nextAttemptAt: { lte: new Date() },
          },
          data: {
            status: "running",
            phase: "fetching",
            errorCode: null,
            errorMessage: null,
            attempts: { increment: 1 },
            fencingToken: { increment: 1 },
            leaseExpiresAt: new Date(Date.now() + 90000),
            heartbeatAt: new Date(),
          },
        });
        if (!changed.count) return null;
        const current = await tx.jobRun.findUniqueOrThrow({
          where: { id: message.data.jobRunId },
        });
        await tx.jobAttempt.create({
          data: {
            jobRunId: current.id,
            number: current.attempts,
            fencingToken: current.fencingToken,
          },
        });
        return current;
      });
      if (!job) continue;
      const abort = new AbortController();
      const heartbeat = setInterval(async () => {
        try {
          const live = await db.jobRun.findUnique({ where: { id: job.id } });
          if (
            !live ||
            live.cancelRequestedAt ||
            live.fencingToken !== job.fencingToken
          ) {
            abort.abort();
            return;
          }
          await db.jobRun.updateMany({
            where: {
              id: job.id,
              fencingToken: job.fencingToken,
              status: "running",
            },
            data: {
              heartbeatAt: new Date(),
              leaseExpiresAt: new Date(Date.now() + 90000),
            },
          });
        } catch {
          abort.abort();
        }
      }, 5000);
      try {
        const payload = job.payload as JobPayload;
        if (job.type === "source.sync") await syncSource(job, abort.signal);
        else if (job.type === "video.transcribe") await extractVideoTranscript(job, abort.signal);
        else {
          const item = await db.contentItem.findFirstOrThrow({
            where: {
              id: payload.itemId,
              ownerId: job.ownerId,
              ...activeContentWhere(),
              type: "article",
            },
          });
          const article = await extractArticle(item.originalUrl, abort.signal);
          await db.$transaction(async (tx) => {
            await assertLease(tx, job.id, job.fencingToken);
            const version = await tx.contentVersion.upsert({
              where: {
                itemId_textHash_normalizerVersion_scope: {
                  itemId: item.id,
                  textHash: article.hash,
                  normalizerVersion: "opc-text-v1",
                  scope: "full_text",
                },
              },
              create: {
                ownerId: job.ownerId,
                itemId: item.id,
                textHash: article.hash,
                text: article.text,
                blocks: article.blocks,
                provenance: { method: "readability", url: article.finalUrl },
              },
              update: {},
            });
            await tx.contentItem.update({
              where: { id: item.id },
              data: {
                textStatus: "available",
                ...(article.title ? { title: article.title } : {}),
                ...(article.author ? { author: article.author } : {}),
              },
            });
            await finish(tx, job.id, job.fencingToken, {
              versionId: version.id,
            });
          });
        }
        await db.jobAttempt.update({
          where: {
            jobRunId_number: { jobRunId: job.id, number: job.attempts },
          },
          data: { finishedAt: new Date() },
        });
      } catch (error) {
        const code =
          error instanceof DomainError
            ? error.code
            : abort.signal.aborted
              ? "JOB_CANCELLED"
              : "PROCESSING_FAILED";
        const message =
          error instanceof DomainError
            ? error.message
            : "处理未完成，请稍后重试。";
        await db.$transaction(async (tx) => {
          const current = await tx.jobRun.findUnique({ where: { id: job.id } });
          if (
            !current ||
            current.fencingToken !== job.fencingToken ||
            current.status !== "running"
          )
            return;
          const retry =
            !current.cancelRequestedAt &&
            job.attempts < job.maxAttempts &&
            [
              "TIMEOUT",
              "RATE_LIMITED",
              "SOURCE_UNAVAILABLE",
              "PROCESSING_FAILED",
            ].includes(code);
          const status = current.cancelRequestedAt
            ? "cancelled"
            : retry
              ? "queued"
              : "failed";
          await tx.jobRun.update({
            where: { id: job.id },
            data: {
              status,
              phase: status,
              nextAttemptAt: new Date(Date.now() + 15000 * 2 ** job.attempts),
              errorCode: code,
              errorMessage: message,
              leaseExpiresAt: null,
              finishedAt: retry ? null : new Date(),
            },
          });
          await tx.jobAttempt.update({
            where: {
              jobRunId_number: { jobRunId: job.id, number: job.attempts },
            },
            data: { finishedAt: new Date(), error: code },
          });
          if (retry)
            await tx.jobOutbox.update({
              where: { jobRunId: job.id },
              data: { deliveredAt: null },
            });
          const payload = job.payload as JobPayload;
          // A superseded/cancelled run must not replace a newer successful
          // collection's health or show a false login/collection failure.
          if (payload.sourceId && !["SOURCE_CHANGED", "SOURCE_NOT_ACTIVE", "JOB_CANCELLED"].includes(code))
            await tx.source.updateMany({
              where: { id: payload.sourceId, ownerId: job.ownerId },
              data: {
                health: "degraded",
                lastAttemptAt: new Date(),
                lastError: message,
              },
            });
          if (payload.itemId && job.type === "content.extract")
            await tx.contentItem.updateMany({
              where: { id: payload.itemId, ownerId: job.ownerId },
              data: { textStatus: "unavailable" },
            });
        });
      } finally {
        clearInterval(heartbeat);
      }
    }
  };
await boss.work<{ jobRunId: string }>(collectQueue, { batchSize: 1, localConcurrency: Number(process.env.WORKER_CONCURRENCY || 2), pollingIntervalSeconds: 1 }, processJobs);
await boss.work<{ jobRunId: string }>(transcriptQueue, { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 1 }, processJobs);
await dispatch();
const timer = setInterval(dispatch, 3000);
console.log(
  "OPC reader worker ready; subscription sync, article extraction and local video transcription enabled.",
);
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  await boss.stop({ graceful: true, timeout: 30000 });
  await db.$disconnect();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
