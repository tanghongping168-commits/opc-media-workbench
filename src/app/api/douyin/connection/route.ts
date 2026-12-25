import { z } from "zod";
import { endpoint } from "@/server/api";
import { douyinConnection, openDouyinConnection } from "@/server/douyin-session";
import { parseDouyinLink } from "@/server/adapters/douyin";
export const GET = endpoint(async (_, ownerId) => douyinConnection(ownerId));
export const POST = endpoint(async (request, ownerId) => {
  const { url } = z.object({ url: z.string().trim().max(2048).default("") }).parse(await request.json());
  const target = url ? parseDouyinLink(url).url : "https://www.douyin.com/";
  return openDouyinConnection(ownerId, target);
});
