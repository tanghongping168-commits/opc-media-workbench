import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { enqueue } from "@/server/jobs";
import { DomainError } from "@/server/errors";
export const POST = endpoint(async (request, ownerId) => { const sourceId = new URL(request.url).pathname.split("/").at(-2)!; if (!await db.source.findFirst({ where: { id: sourceId, ownerId, status: "active", type: { in: ["rss", "bilibili", "douyin", "youtube"] } } })) throw new DomainError("SOURCE_NOT_ACTIVE", "来源不存在或已暂停。", 404); const job = await enqueue(ownerId, "source.sync", { sourceId }, request.headers.get("idempotency-key") || undefined); return { jobRunId: job.id, status: job.status }; });

