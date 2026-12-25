import { endpoint } from "@/server/api";
import { xSelections } from "@/contracts/x";
import { db } from "@/server/db";
import { readXCursor } from "@/server/x-reader";
import { lockOwner } from "@/server/services/common";
import { DomainError } from "@/server/errors";
export const PATCH = endpoint(async (request, ownerId) => {
  const input = xSelections.parse(await request.json()), id = new URL(request.url).pathname.split("/").pop()!;
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const source = await tx.source.findFirst({ where: { id, ownerId, type: { in: ["x", "weibo"] }, status: { in: ["active", "paused"] } } });
    if (!source) throw new DomainError("NOT_FOUND", "贴文订阅不存在。", 404);
    const before = readXCursor(source.cursor);
    await tx.source.update({ where: { id }, data: { cursor: { ...before, ...input, historyCursor: null, historyPages: 0, generation: before.generation + 1 }, intervalMin: input.interval, historyDays: input.days, nextCheckAt: new Date() } });
    return { ok: true };
  });
});
