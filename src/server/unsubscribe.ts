import { db } from "./db";
import { DomainError } from "./errors";
import { lockOwner } from "./services/common";
import type { Prisma } from "@/generated/prisma/client";

function videoWhere(ownerId: string, sourceId: string): Prisma.ContentItemWhereInput {
  return { ownerId, type: "video", deletedAt: null, sources: { some: { sourceId } } };
}
function exclusiveVideoWhere(ownerId: string, sourceId: string): Prisma.ContentItemWhereInput {
  return { ...videoWhere(ownerId, sourceId), NOT: { sources: { some: { sourceId: { not: sourceId }, source: { ownerId, type: { in: ["bilibili", "douyin", "youtube"] } } } } } };
}
export async function removalPreview(ownerId: string, sourceId: string) {
  const source = await db.source.findFirst({ where: { id: sourceId, ownerId } });
  if (!source) throw new DomainError("NOT_FOUND", "订阅不存在。", 404);
  const exclusive = exclusiveVideoWhere(ownerId, sourceId);
  const [totalVideos, exclusiveVideos, savedVideos, libraryVideos] = await db.$transaction([
    db.contentItem.count({ where: videoWhere(ownerId, sourceId) }),
    db.contentItem.count({ where: exclusive }),
    db.contentItem.count({ where: { ...exclusive, libraryAt: null, state: { is: { saved: true } } } }),
    db.contentItem.count({ where: { ...exclusive, libraryAt: { not: null } } }),
  ]);
  return { id: source.id, name: source.name, type: source.type, totalVideos, removeVideos: exclusiveVideos - libraryVideos, savedVideos, libraryVideos, sharedVideos: totalVideos - exclusiveVideos };
}
export async function unsubscribe(ownerId: string, sourceId: string, confirmed: boolean, keepSaved = false) {
  const result = await db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const source = await tx.source.findFirst({ where: { id: sourceId, ownerId } });
    if (!source) throw new DomainError("NOT_FOUND", "订阅不存在。", 404);
    const videoSource = ["bilibili", "douyin", "youtube"].includes(source.type);
    if (videoSource && !confirmed) throw new DomainError("CONFIRM_REQUIRED", "请确认取消订阅并移除该博主的视频（包括收藏）。", 400);
    let removedVideos = 0;
    let keptVideos = 0;
    let removedItemIds: string[] = [];
    if (videoSource) {
      const exclusive = exclusiveVideoWhere(ownerId, sourceId);
      if (keepSaved) {
        keptVideos = (await tx.contentItem.updateMany({ where: { ...exclusive, libraryAt: null, state: { is: { saved: true } } }, data: { libraryAt: new Date(), expiredAt: null } })).count;
      }
      const items = await tx.contentItem.findMany({ where: { ...exclusive, libraryAt: null }, select: { id: true } });
      const ids = items.map(item => item.id);
      removedItemIds = ids;
      removedVideos = (await tx.contentItem.updateMany({ where: { ownerId, id: { in: ids } }, data: { deletedAt: new Date() } })).count;
      await tx.itemState.updateMany({ where: { ownerId, itemId: { in: ids } }, data: { saved: false, later: false, readState: "unread", readProgress: 0 } });
    }
    await tx.source.delete({ where: { id: source.id } });
    return { ok: true, removedVideos, keptVideos, removedItemIds };
  });
  // Workers lock JobRun before collection. Cancel after releasing collection to avoid lock inversion.
  // A page fetched before deletion still cannot commit: every sync rechecks the source inside collection.
  await db.jobRun.updateMany({ where: { ownerId, type: "source.sync", payload: { path: ["sourceId"], equals: sourceId }, status: { in: ["queued", "running"] } }, data: { status: "cancelled", phase: "unsubscribed", cancelRequestedAt: new Date(), finishedAt: new Date(), leaseExpiresAt: null, fencingToken: { increment: 1 }, errorCode: "UNSUBSCRIBED", errorMessage: "订阅已取消。" } });
  if (result.removedItemIds.length) await db.jobRun.updateMany({ where: { ownerId, type: "video.transcribe", OR: result.removedItemIds.map(itemId => ({ payload: { path: ["itemId"], equals: itemId } })), status: { in: ["queued", "running"] } }, data: { status: "cancelled", phase: "unsubscribed", cancelRequestedAt: new Date(), finishedAt: new Date(), leaseExpiresAt: null, fencingToken: { increment: 1 }, errorCode: "UNSUBSCRIBED", errorMessage: "视频已随取消订阅移除，文案提取已停止。" } });
  return { ok: result.ok, removedVideos: result.removedVideos, ...(keepSaved ? { keptVideos: result.keptVideos } : {}) };
}
