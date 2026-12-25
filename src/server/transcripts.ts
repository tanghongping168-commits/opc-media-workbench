import { z } from "zod";
import { db } from "./db";
import { DomainError } from "./errors";
import { activeContentWhere } from "./retention";
import { enqueueInTransaction } from "./jobs";
import { transcriptSegments, type TranscriptView } from "@/contracts/transcript";

export const TRANSCRIPT_SCOPE = "video_transcript";
export async function transcriptItem(ownerId: string, itemId: string) {
  const item = await db.contentItem.findFirst({ where: { id: itemId, ownerId, type: "video", platform: { in: ["bilibili", "douyin"] }, ...activeContentWhere() } });
  if (!item?.externalId) throw new DomainError("NOT_FOUND", "视频不存在或已移除。请先将推荐视频加入订阅后再提取。", 404);
  return item;
}
export async function getTranscript(ownerId: string, itemId: string, versionId?: string): Promise<TranscriptView> {
  await transcriptItem(ownerId, itemId);
  const [version, job] = await Promise.all([
    db.contentVersion.findFirst({ where: { ownerId, itemId, scope: TRANSCRIPT_SCOPE, ...(versionId ? { id: versionId } : {}) }, orderBy: [{ fetchedAt: "desc" }, { id: "desc" }] }),
    db.jobRun.findFirst({ where: { ownerId, type: "video.transcribe", payload: { path: ["itemId"], equals: itemId } }, orderBy: { createdAt: "desc" }, select: { id: true, status: true, phase: true, errorMessage: true, events: { orderBy: { createdAt: "desc" }, take: 1, select: { message: true } } } }),
  ]);
  if (versionId && !version) throw new DomainError("NOT_FOUND", "逐字稿版本不存在。", 404);
  const provenance = z.object({ method: z.string(), language: z.string() }).safeParse(version?.provenance);
  return { transcript: version ? { id: version.id, text: version.text, segments: transcriptSegments.parse(version.blocks), method: provenance.success ? provenance.data.method : "local-asr", language: provenance.success ? provenance.data.language : "unknown", createdAt: version.fetchedAt.toISOString() } : null, job: job ? { id: job.id, status: job.status, phase: job.phase, errorMessage: job.errorMessage, message: job.events[0]?.message ?? null } : null };
}
export async function startTranscript(ownerId: string, itemId: string, requestKey?: string) {
  await transcriptItem(ownerId, itemId);
  return db.$transaction(async tx => {
    const version = await tx.contentVersion.findFirst({ where: { ownerId, itemId, scope: TRANSCRIPT_SCOPE }, select: { id: true } });
    if (version) return { cached: true };
    const job = await enqueueInTransaction(tx, ownerId, "video.transcribe", { itemId }, requestKey);
    return { jobId: job.id, cached: false };
  });
}
