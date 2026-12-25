import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { enqueue } from "@/server/jobs";
import { DomainError } from "@/server/errors";
import { activeContentWhere } from "@/server/retention";
export const POST = endpoint(async (request, ownerId) => {
  const itemId = new URL(request.url).pathname.split("/").at(-2)!;
  if (!await db.contentItem.findFirst({where:{id:itemId,ownerId,...activeContentWhere(),type:"article"}})) throw new DomainError("NOT_FOUND","文章不存在。",404);
  return enqueue(ownerId,"content.extract",{itemId},request.headers.get("idempotency-key") || undefined);
});
