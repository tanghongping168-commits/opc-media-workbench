import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import { DomainError } from "@/server/errors";
import { lockOwner } from "@/server/services/common";
import { daysAgo, RETENTION_DAYS } from "@/contracts/retention";
export const PATCH = endpoint(async(request,ownerId) => {
  const itemId = new URL(request.url).pathname.split("/").at(-2)!;
  const data = z.object({readState:z.enum(["unread","read","studied"]).optional(),saved:z.boolean().optional(),later:z.boolean().optional(),archived:z.boolean().optional(),readProgress:z.number().min(0).max(1).optional()}).parse(await request.json());
  return db.$transaction(async tx => {
    await lockOwner(tx,ownerId,"collection");
    const item = await tx.contentItem.findFirst({where:{id:itemId,ownerId,deletedAt:null}});
    if(!item) throw new DomainError("NOT_FOUND","内容不存在。",404);
    const state = await tx.itemState.upsert({where:{itemId},create:{ownerId,itemId,...data},update:data});
    await tx.contentItem.update({where:{id:itemId},data:{expiredAt:state.saved || item.libraryAt || !item.publishedAt || item.publishedAt >= daysAgo(RETENTION_DAYS) ? null : new Date()}});
    return state;
  });
});
