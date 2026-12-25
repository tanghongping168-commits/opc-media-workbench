import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import { categoryName, DEFAULT_VIDEO_CATEGORY } from "@/contracts/video-categories";
import { ensureVideoCategory } from "@/server/video-categories";
import { lockOwner } from "@/server/services/common";
import { DomainError } from "@/server/errors";
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), name: categoryName, newName: categoryName }),
  z.object({ action: z.literal("delete"), name: categoryName, confirmed: z.literal(true) }),
  z.object({ action: z.literal("merge"), name: categoryName, target: categoryName, confirmed: z.literal(true) }),
  z.object({ action: z.literal("reorder"), names: z.array(categoryName).max(500) }),
  z.object({ action: z.literal("moveCreators"), sourceIds: z.array(z.string().min(1)).min(1).max(200), target: categoryName, confirmed: z.literal(true) }),
]);
export const POST = endpoint(async (request, ownerId) => {
  const input = command.parse(await request.json());
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const sources = await tx.source.findMany({ where: { ownerId, type: { in: ["bilibili", "douyin", "youtube", "x", "weibo"] } }, select: { id: true, folder: true } });
    const categories = await tx.videoCategory.findMany({ where: { ownerId } });
    const names = new Set([...categories.map(category => category.name), ...sources.map(source => source.folder), DEFAULT_VIDEO_CATEGORY]);
    const requireName = (name: string) => { if (!names.has(name)) throw new DomainError("CATEGORY_CHANGED", "分类已变更，请刷新后重试。", 409); };
    if (input.action === "reorder") {
      const expected = [...names].filter(name => name !== DEFAULT_VIDEO_CATEGORY);
      if (input.names.length !== expected.length || new Set(input.names).size !== expected.length || expected.some(name => !input.names.includes(name))) throw new DomainError("CATEGORY_CHANGED", "分类列表已变化，请刷新后排序。", 409);
      for (let index = 0; index < input.names.length; index++) {
        const category = await ensureVideoCategory(tx, ownerId, input.names[index]);
        await tx.videoCategory.update({ where: { id: category.id }, data: { position: index + 1 } });
      }
      return { ok: true };
    }
    if (input.action === "moveCreators") {
      requireName(input.target);
      const ids = [...new Set(input.sourceIds)];
      if (sources.filter(source => ids.includes(source.id)).length !== ids.length) throw new DomainError("NOT_FOUND", "部分博主不存在或不属于当前账号。", 404);
      await ensureVideoCategory(tx, ownerId, input.target);
      const changed = await tx.source.updateMany({ where: { ownerId, id: { in: ids }, type: { in: ["bilibili", "douyin", "youtube", "x", "weibo"] } }, data: { folder: input.target } });
      return { ok: true, moved: changed.count };
    }
    requireName(input.name);
    if (input.name === DEFAULT_VIDEO_CATEGORY) throw new DomainError("DEFAULT_CATEGORY", "未分类是系统收纳区，不能删除或重命名。", 400);
    const target = input.action === "rename" ? input.newName : input.action === "merge" ? input.target : DEFAULT_VIDEO_CATEGORY;
    if (target === input.name) return { ok: true, moved: 0 };
    if (input.action === "rename" && names.has(target)) throw new DomainError("CATEGORY_EXISTS", "已有同名分类，可使用合并功能。", 409);
    if (input.action === "merge") requireName(target);
    const previous = await ensureVideoCategory(tx, ownerId, input.name);
    if (input.action === "rename") await tx.videoCategory.update({ where: { id: previous.id }, data: { name: target } });
    else { await ensureVideoCategory(tx, ownerId, target); await tx.videoCategory.delete({ where: { id: previous.id } }); }
    const changed = await tx.source.updateMany({ where: { ownerId, folder: input.name, type: { in: ["bilibili", "douyin", "youtube", "x", "weibo"] } }, data: { folder: target } });
    return { ok: true, moved: changed.count, target };
  });
});
