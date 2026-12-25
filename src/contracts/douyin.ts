import { z } from "zod";
import { historyDaysInput } from "./retention";

export const douyinInput = z.object({
  url: z.string().trim().min(1).max(2048),
  name: z.string().trim().max(120).default(""),
  folder: z.string().trim().min(1).max(80).default("未分类"),
  intervalMin: z.number().int().min(15).max(10080).default(60),
  historyDays: historyDaysInput.default(365),
});
export const douyinCursor = z.object({
  secUid: z.string().regex(/^[\w-]{10,128}$/),
  avatarUrl: z.string().nullable().default(null),
  total: z.number().int().nonnegative().nullable().default(null),
  nextCursor: z.string().regex(/^\d+$/).default("0"),
  historyComplete: z.boolean().default(false),
  pages: z.number().int().nonnegative().default(0),
  imported: z.number().int().nonnegative().default(0),
  generation: z.number().int().nonnegative().default(0),
  recentCursors: z.array(z.string()).max(64).default([]),
  lastFullSyncAt: z.string().nullable().default(null),
});
export type DouyinCreator = { secUid: string; name: string; url: string; avatarUrl: string | null };
