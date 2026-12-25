import { endpoint } from "@/server/api"; import { db } from "@/server/db";
export const POST = endpoint(async (request, ownerId) => { const id = new URL(request.url).pathname.split("/").at(-2)!; await db.jobRun.updateMany({ where: { id, ownerId, status: "queued" }, data: { status: "cancelled", phase: "cancelled", cancelRequestedAt: new Date(), finishedAt: new Date() } }); await db.jobRun.updateMany({ where: { id, ownerId, status: "running" }, data: { cancelRequestedAt: new Date() } }); return { ok: true }; });

