import { z } from "zod";
import { endpoint } from "@/server/api";
import { resolveDouyinLink } from "@/server/douyin-browser";
export const POST = endpoint(async (request, ownerId) => {
  const { url } = z.object({ url: z.string().trim().min(1).max(2048) }).parse(await request.json());
  return resolveDouyinLink(ownerId, url, AbortSignal.timeout(55000));
});
