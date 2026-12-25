import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { activeContentWhere } from "@/server/retention";
import { readYoutubeDetails } from "@/server/adapters/youtube";
import { DomainError } from "@/server/errors";

export const GET = endpoint(async (request, ownerId) => {
  const id = new URL(request.url).pathname.split("/").at(-2)!;
  const item = await db.contentItem.findFirst({ where: { id, ownerId, type: "video", platform: "youtube", ...activeContentWhere() } });
  if (!item?.externalId) throw new DomainError("NOT_FOUND", "视频不存在。", 404);
  return Response.json(await readYoutubeDetails(item.externalId, request.signal), { headers: { "Cache-Control": "private, max-age=180" } });
});
