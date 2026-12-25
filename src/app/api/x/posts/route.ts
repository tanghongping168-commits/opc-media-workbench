import { endpoint } from "@/server/api";
import { xFeed } from "@/server/x-reader";
export const GET = endpoint(async (_, ownerId) => xFeed(ownerId));
