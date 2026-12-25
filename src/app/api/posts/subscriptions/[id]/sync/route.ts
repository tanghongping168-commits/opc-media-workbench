import { endpoint } from "@/server/api";
import { collectXSource } from "@/server/x-reader";
export const POST = endpoint(async (request, ownerId) => collectXSource(ownerId, new URL(request.url).pathname.split("/").at(-2)!, request.signal));
