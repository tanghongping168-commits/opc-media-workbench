import { z } from "zod";
import { endpoint } from "@/server/api";
import { playbackStream } from "@/server/playback";
import { streamMedia } from "@/server/media-stream";
export const GET = endpoint(async (request, ownerId) => {
  const url = new URL(request.url), itemId = url.pathname.split("/").at(-2)!;
  const token = z.uuid().parse(url.searchParams.get("token"));
  const entry = await playbackStream(ownerId, itemId, token);
  const track = z.string().regex(/^[av]\d+$/).optional().parse(url.searchParams.get("track") || undefined);
  const urls = track ? [...(entry.source.dash?.video || []), ...(entry.source.dash?.audio || [])].find(value => value.id === track)?.urls || [] : entry.source.urls;
  return streamMedia(urls, entry.platform, request.headers.get("range"), request.signal);
});
