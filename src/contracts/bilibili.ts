import { z } from "zod";
import { historyDaysInput } from "./retention";
import type { douyinCursor } from "./douyin";
import type { YoutubeCursor } from "./youtube";

export const bilibiliInput = z.object({
  url: z.string().trim().min(1).max(2048),
  name: z.string().trim().max(120).default(""),
  folder: z.string().trim().min(1).max(80).default("未分类"),
  intervalMin: z.number().int().min(15).max(10080).default(60),
  historyDays: historyDaysInput.default(365),
});
export const biliCursor = z.object({
  uid: z.string().regex(/^[1-9]\d{0,15}$/),
  avatarUrl: z.string().nullable().default(null),
  total: z.number().int().nonnegative().nullable().default(null),
  afterAid: z.string().nullable().default(null),
  historyComplete: z.boolean().default(false),
  pages: z.number().int().nonnegative().default(0),
  imported: z.number().int().nonnegative().default(0),
  generation: z.number().int().nonnegative().default(0),
  recentAids: z.array(z.string()).max(64).default([]),
  lastFullSyncAt: z.string().nullable().default(null),
});
export type BiliCursor = z.infer<typeof biliCursor>;
export type CreatorView = {
  avatarUrl?: string | null;
  id: string;
  type: string;
  name: string;
  url: string;
  folder: string;
  status: string;
  health: string;
  intervalMin: number;
  historyDays: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextCheckAt: string;
  cursor: BiliCursor | z.infer<typeof douyinCursor> | YoutubeCursor | null;
  videoCount: number;
  activeJob: { id: string; status: string } | null;
};
export type VideoView = {
  avatarUrl?: string | null;
  libraryAt?: string | null;
  platform: string;
  id: string;
  externalId: string;
  title: string;
  description: string;
  originalUrl: string;
  author: string | null;
  coverUrl: string | null;
  publishedAt: string | null;
  metrics: { views?: number | null; likes?: number | null; duration?: number | null; publishedLabel?: string; dateApproximate?: boolean; youtubeSection?: "videos" | "shorts" | "streams" } | null;
  state: { saved: boolean; later: boolean; readState: string } | null;
  sources: { source: { id: string; name: string; folder: string } }[];
};
export type VideoPage = {
  items: VideoView[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  counts: { all: number; saved: number; later: number; watched: number };
};
