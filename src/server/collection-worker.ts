import { db } from "./db";
import { readFeed } from "./adapters/rss";
import { ingest } from "./ingest";
import { assertLease, finish, type JobPayload } from "./jobs";
import { lockOwner } from "./services/common";
import { syncBilibili } from "./bilibili-worker";
import { syncYoutube } from "./youtube-worker";
import { syncDouyin } from "./douyin-worker";
import { syncX } from "./x-reader";
import { DomainError } from "./errors";
export async function syncSource(
  job: { id: string; ownerId: string; fencingToken: number; payload: unknown },
  signal: AbortSignal,
) {
  const payload = job.payload as JobPayload;
  const source = await db.source.findFirst({
    where: {
      id: payload.sourceId,
      ownerId: job.ownerId,
      status: "active",
      type: { in: ["rss", "bilibili", "douyin", "youtube", "x", "weibo"] },
    },
  });
  if (!source)
    throw new DomainError("SOURCE_NOT_ACTIVE", "订阅已暂停或不存在。", 409);
  if (source.type === "bilibili") return syncBilibili(job, signal);
  if (source.type === "douyin") return syncDouyin(job, signal);
  if (source.type === "youtube") return syncYoutube(job, signal);
  if (["x", "weibo"].includes(source.type)) return syncX(job, signal);
  const feed = await readFeed(source.url, signal);
  await db.$transaction(
    async (tx) => {
      await assertLease(tx, job.id, job.fencingToken);
      await lockOwner(tx, job.ownerId, "collection");
      const result = await ingest(tx, job.ownerId, source.id, feed.items);
      await tx.collectionRun.create({
        data: { ownerId: job.ownerId, jobRunId: job.id, ...result },
      });
      await tx.source.update({
        where: { id: source.id },
        data: {
          health: "ready",
          lastSuccessAt: new Date(),
          lastAttemptAt: new Date(),
          lastError: null,
        },
      });
      await finish(tx, job.id, job.fencingToken, { counts: result.counts });
    },
    { timeout: 40_000 },
  );
}
