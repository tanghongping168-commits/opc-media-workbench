import { endpoint } from "@/server/api"; import { db } from "@/server/db";
export const GET = endpoint(async (_, ownerId) => db.jobRun.findMany({ where: { ownerId }, take: 50, orderBy: { createdAt: "desc" }, select: { id: true, type: true, status: true, phase: true, attempts: true, errorMessage: true, createdAt: true, updatedAt: true, result: true } }));

