import { endpoint } from "@/server/api"; import { db } from "@/server/db"; import { DomainError } from "@/server/errors";
export const GET = endpoint(async (request, ownerId) => { const job = await db.jobRun.findFirst({ where: { id: new URL(request.url).pathname.split("/").pop(), ownerId }, include: { events: { orderBy: { createdAt: "asc" }, take: 100 } } }); if (!job) throw new DomainError("NOT_FOUND", "任务不存在。", 404); return job; });

