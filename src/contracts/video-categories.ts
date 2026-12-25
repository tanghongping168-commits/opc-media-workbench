import { z } from "zod";
export const categoryName = z.string().trim().min(1).max(80);
export const videoPlatforms = [
  { id: "bilibili", label: "B站" },
  { id: "douyin", label: "抖音" },
  { id: "youtube", label: "YouTube" },
] as const;
export const DEFAULT_VIDEO_CATEGORY = "未分类";
export type VideoCategory = { id: string | null; name: string; position?: number; creatorCount?: number; isDefault?: boolean };
export type CategoryView = "source" | "type";
