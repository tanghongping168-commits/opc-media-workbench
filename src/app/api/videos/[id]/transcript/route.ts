import { endpoint } from "@/server/api";
import { z } from "zod";
import { getTranscript, startTranscript } from "@/server/transcripts";
export const GET = endpoint(async (request, ownerId) => {
  const url = new URL(request.url);
  const version = z.string().min(1).max(120).nullable().parse(url.searchParams.get("version"));
  const transcript = await getTranscript(ownerId, url.pathname.split("/").at(-2)!, version ?? undefined);
  return Response.json(transcript, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = endpoint(async (request, ownerId) => startTranscript(ownerId, new URL(request.url).pathname.split("/").at(-2)!, request.headers.get("idempotency-key") || undefined));
