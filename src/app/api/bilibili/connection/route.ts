import { endpoint } from "@/server/api";
import { openPlatformConnection, platformConnection } from "@/server/douyin-session";
export const GET = endpoint(async (_, ownerId) => platformConnection(ownerId, "bilibili"));
export const POST = endpoint(async (_, ownerId) => openPlatformConnection(ownerId, "bilibili", "https://passport.bilibili.com/login"));
