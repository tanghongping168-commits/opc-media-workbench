import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import { categoryName, DEFAULT_VIDEO_CATEGORY } from "@/contracts/video-categories";
import { ensureVideoCategory } from "@/server/video-categories";
import { lockOwner } from "@/server/services/common";

export const GET = endpoint(async (_, ownerId) => {
  const [categories, sources] = await db.$transaction([
    db.videoCategory.findMany({ where: { ownerId }, orderBy: [{ position: "asc" }, { name: "asc" }], select: { id: true, name: true, position: true } }),
    db.source.findMany({ where: { ownerId, type: { in: ["bilibili", "douyin", "youtube", "x", "weibo"] } }, select: { folder: true } }),
  ]);
  const result = new Map<string, { id: string | null; name: string }>();
  result.set(DEFAULT_VIDEO_CATEGORY, { id: null, name: DEFAULT_VIDEO_CATEGORY });
  for (const source of sources) result.set(source.folder, { id: null, name: source.folder });
  for (const category of categories) result.set(category.name, category);
  return [...result.values()].map(category => ({ ...category, creatorCount: sources.filter(source => source.folder === category.name).length, isDefault: category.name === DEFAULT_VIDEO_CATEGORY })).sort((a, b) => a.isDefault ? -1 : b.isDefault ? 1 : ((a as { position?: number }).position ?? 999999) - ((b as { position?: number }).position ?? 999999) || a.name.localeCompare(b.name, "zh-CN"));
});
export const POST = endpoint(async (request, ownerId) => {
  const { name } = z.object({ name: categoryName }).parse(await request.json());
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    return ensureVideoCategory(tx, ownerId, name);
  });
});
