import { endpoint } from "@/server/api";
import { saveWeiboSession, weiboSession } from "@/server/weibo-session";
export const GET = endpoint(async (_, ownerId) => ({ connected: !!await weiboSession(ownerId) }));
export const POST = endpoint(async (request, ownerId) => saveWeiboSession(ownerId, await request.json()));
