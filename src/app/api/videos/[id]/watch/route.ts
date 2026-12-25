import { endpoint } from "@/server/api";
import { videoWatch } from "@/server/video-watch";
import { z } from "zod";
export const GET = endpoint(async (request, ownerId) => {
  const url = new URL(request.url), id = url.pathname.split("/").at(-2)!;
  const kind = z.enum(["related", "comments", "danmaku", "details"]).parse(url.searchParams.get("kind") || "related");
  const page = z.coerce.number().int().min(1).max(200).parse(url.searchParams.get("page") || 1);
  const sort = z.enum(["hot", "latest"]).parse(url.searchParams.get("sort") || "hot");
  const cursor = z.string().max(1024).regex(/^[A-Za-z0-9+/=_-]+$/).parse(url.searchParams.get("cursor") || "0");
  return Response.json(await videoWatch(ownerId, id, kind, page, sort, cursor), { headers: { "Cache-Control": "private, no-store" } });
});
