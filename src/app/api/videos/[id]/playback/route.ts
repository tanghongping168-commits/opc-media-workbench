import { z } from "zod";
import { endpoint } from "@/server/api";
import { playback } from "@/server/playback";
export const GET = endpoint(async (request, ownerId) => {
  const url = new URL(request.url), itemId = url.pathname.split("/").at(-2)!;
  const quality = z.string().regex(/^(best|\d{1,4})$/).parse(url.searchParams.get("quality") || "best");
  return Response.json(await playback(ownerId, itemId, quality, url.searchParams.get("fresh") === "1"), { headers: { "Cache-Control": "private, no-store" } });
});
