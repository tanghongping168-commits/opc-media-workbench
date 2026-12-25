import { z } from "zod";
import { endpoint } from "@/server/api";
import { playbackStream } from "@/server/playback";
import { dashManifest } from "@/server/dash-manifest";
import { DomainError } from "@/server/errors";
export const GET = endpoint(async (request, ownerId) => {
  const url = new URL(request.url), itemId = url.pathname.split("/").at(-2)!;
  const token = z.uuid().parse(url.searchParams.get("token"));
  const entry = await playbackStream(ownerId, itemId, token);
  if (!entry.source.dash) throw new DomainError("NOT_FOUND", "视频清单不存在。", 404);
  return new Response(dashManifest(entry.source, itemId, token), { headers: { "Content-Type": "application/dash+xml", "Cache-Control": "private, no-store" } });
});
