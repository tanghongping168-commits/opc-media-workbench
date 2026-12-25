import { endpoint } from "@/server/api";
import { douyinCursor } from "@/contracts/douyin";
import { db } from "@/server/db";
import { enqueueInTransaction } from "@/server/jobs";
import { lockOwner } from "@/server/services/common";
import { DomainError } from "@/server/errors";
export const POST = endpoint(async (request, ownerId) => db.$transaction(async tx => {
  const id = new URL(request.url).pathname.split("/").at(-2)!;
  await lockOwner(tx, ownerId, "collection");
  const source = await tx.source.findFirst({ where: { id, ownerId, type: "douyin", status: "active" } });
  if (!source) throw new DomainError("NOT_FOUND", "抖音订阅不存在或已暂停。", 404);
  const active = await tx.jobRun.findMany({ where: { ownerId, type: "source.sync", status: { in: ["queued", "running"] } }, select: { payload: true } });
  if (active.some(job => (job.payload as { sourceId?: string }).sourceId === id)) throw new DomainError("DOUYIN_SYNC_RUNNING", "请等待当前同步结束后再重新扫描。", 409);
  const cursor = douyinCursor.parse(source.cursor);
  await tx.source.update({ where: { id }, data: { cursor: { ...cursor, nextCursor: "0", recentCursors: [], historyComplete: false, generation: cursor.generation + 1 }, lastError: null } });
  const job = await enqueueInTransaction(tx, ownerId, "source.sync", { sourceId: id });
  return { jobRunId: job.id };
}));
