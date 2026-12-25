import { endpoint } from "@/server/api";
import { xFeed } from "@/server/x-reader";
export const GET = endpoint(async (_request, ownerId) => xFeed(ownerId, ["x", "weibo"]));
