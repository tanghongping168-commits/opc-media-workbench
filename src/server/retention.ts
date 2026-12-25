import type { Prisma } from "@/generated/prisma/client";
import { db } from "./db";
import { lockOwner } from "./services/common";
import { daysAgo, RETENTION_DAYS } from "@/contracts/retention";
// Query-time eligibility closes the gap between hourly cleanup runs.
export function activeContentWhere(now = new Date()): Prisma.ContentItemWhereInput {
  return { deletedAt: null, expiredAt: null, OR: [
    { publishedAt: null }, { publishedAt: { gte: daysAgo(RETENTION_DAYS, now) } },
    { state: { is: { saved: true } } },
    { libraryAt: { not: null } },
  ] };
}
export function timeRangeWhere(range: string, state: string, now = new Date()): Prisma.ContentItemWhereInput {
  // A user's saved library must always expose older saved content.
  if (range === "all" || state === "saved") return {};
  return { OR: [{ publishedAt: null }, { publishedAt: { gte: daysAgo(Number(range), now) } }] };
}
export async function expireUnsavedContent(now = new Date(), ownerId?: string) {
  const eligible: Prisma.ContentItemWhereInput = {
    ...(ownerId ? { ownerId } : {}), deletedAt: null, expiredAt: null,
    publishedAt: { lt: daysAgo(RETENTION_DAYS, now) }, libraryAt: null,
    OR: [{ state: { is: null } }, { state: { is: { saved: false } } }],
  };
  const owners = await db.contentItem.findMany({where:eligible,distinct:["ownerId"],select:{ownerId:true}});
  let count = 0;
  for(const owner of owners) count += await db.$transaction(async tx => {
    await lockOwner(tx, owner.ownerId, "collection");
    const updated = await tx.contentItem.updateMany({where:{...eligible,ownerId:owner.ownerId},data:{expiredAt:now}});
    return updated.count;
  });
  return count;
}
