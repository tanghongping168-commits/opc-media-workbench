import { createHash, randomUUID } from "node:crypto";
import { db } from "./db";
import { DomainError } from "./errors";
import type { Prisma } from "@/generated/prisma/client";
export type Tx = Prisma.TransactionClient;
export const readerJobTypes = ["source.sync", "content.extract", "video.transcribe"] as const;
export type JobPayload = { sourceId?: string; itemId?: string };
export async function enqueue(
  ownerId: string,
  type: (typeof readerJobTypes)[number],
  payload: JobPayload,
  operationKey: string = randomUUID(),
) {
  return db.$transaction((tx) =>
    enqueueInTransaction(tx, ownerId, type, payload, operationKey),
  );
}
export async function enqueueInTransaction(
  tx: Tx,
  ownerId: string,
  type: (typeof readerJobTypes)[number],
  payload: JobPayload,
  operationKey: string = randomUUID(),
) {
  const hash = createHash("sha256")
    .update(JSON.stringify({ type, payload }))
    .digest("hex");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ownerId + ":job-key:" + operationKey}))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ownerId + ":" + type + ":" + JSON.stringify(payload)}))`;
  const receipt = await tx.idempotencyRecord.findUnique({
    where: {
      ownerId_operation_requestKey: {
        ownerId,
        operation: "enqueue",
        requestKey: operationKey,
      },
    },
  });
  if (receipt) {
    if (receipt.payloadHash !== hash)
      throw new DomainError(
        "IDEMPOTENCY_CONFLICT",
        "相同操作标识不能对应不同请求。",
        409,
      );
    return tx.jobRun.findUniqueOrThrow({
      where: { id: (receipt.result as { jobRunId: string }).jobRunId },
    });
  }
  const old = await tx.jobRun.findUnique({
    where: { ownerId_operationKey: { ownerId, operationKey } },
  });
  if (old) {
    if (old.inputHash !== hash)
      throw new DomainError(
        "IDEMPOTENCY_CONFLICT",
        "相同操作标识不能对应不同请求。",
        409,
      );
    return old;
  }
  const active = await tx.jobRun.findFirst({
    where: {
      ownerId,
      type,
      inputHash: hash,
      status: { in: ["queued", "running"] },
    },
  });
  const job =
    active ??
    (await tx.jobRun.create({
      data: {
        ownerId,
        type,
        payload,
        inputHash: hash,
        operationKey,
        maxAttempts: type === "video.transcribe" ? 1 : 3,
        outbox: { create: {} },
        events: { create: { phase: "queued", message: "任务已排队" } },
      },
    }));
  await tx.idempotencyRecord.create({
    data: {
      ownerId,
      operation: "enqueue",
      requestKey: operationKey,
      payloadHash: hash,
      result: { jobRunId: job.id },
    },
  });
  return job;
}
export async function assertLease(tx: Tx, id: string, fencingToken: number) {
  await tx.$queryRaw`SELECT id FROM "JobRun" WHERE id = ${id} FOR UPDATE`;
  const job = await tx.jobRun.findFirst({
    where: {
      id,
      fencingToken,
      status: "running",
      cancelRequestedAt: null,
      leaseExpiresAt: { gt: new Date() },
    },
  });
  if (!job)
    throw new DomainError("JOB_CANCELLED", "任务已停止或执行权已过期。", 409);
  return job;
}
export async function finish(
  tx: Tx,
  id: string,
  token: number,
  result: Prisma.InputJsonValue,
  status = "succeeded",
) {
  await assertLease(tx, id, token);
  await tx.jobRun.update({
    where: { id },
    data: {
      status,
      phase: status,
      result,
      finishedAt: new Date(),
      leaseExpiresAt: null,
      events: {
        create: {
          phase: status,
          message:
            status === "succeeded" ? "任务完成" : "任务部分完成，查看运行详情",
        },
      },
    },
  });
}

// Discontinued jobs must never be picked up after the product is narrowed to a reader.
export async function retireRemovedJobs() {
  return db.$transaction(async (tx) => {
    const removed = await tx.jobRun.findMany({
      where: {
        type: { notIn: [...readerJobTypes] },
        status: { in: ["queued", "running"] },
      },
      select: { id: true },
      take: 100,
    });
    let count = 0;
    for (const job of removed) {
      const changed = await tx.jobRun.updateMany({
        where: {
          id: job.id,
          type: { notIn: [...readerJobTypes] },
          status: { in: ["queued", "running"] },
        },
        data: {
          status: "cancelled",
          phase: "feature_removed",
          cancelRequestedAt: new Date(),
          finishedAt: new Date(),
          leaseExpiresAt: null,
          fencingToken: { increment: 1 },
          errorCode: "FEATURE_REMOVED",
          errorMessage: "此功能已从阅读器版本中移除。",
        },
      });
      if (changed.count) {
        count++;
        await tx.jobAttempt.updateMany({
          where: { jobRunId: job.id, finishedAt: null },
          data: { finishedAt: new Date(), error: "FEATURE_REMOVED" },
        });
        await tx.jobEvent.create({
          data: {
            jobRunId: job.id,
            phase: "cancelled",
            message: "功能已移除，后台任务已停止。",
          },
        });
      }
    }
    return count;
  });
}
