import { z } from "zod";
import { historyDaysInput } from "./retention";

export const youtubeSectionOptions = [
  { id: "videos", label: "视频" },
  { id: "shorts", label: "Shorts" },
  { id: "streams", label: "直播回放" },
] as const;
export const youtubeSection = z.enum(["videos", "shorts", "streams"]);
export type YoutubeSection = z.infer<typeof youtubeSection>;
export const youtubeSectionsInput = z.array(youtubeSection).min(1).max(3)
  .refine(value => new Set(value).size === value.length, "栏目不能重复")
  .transform(value => youtubeSectionOptions.map(option => option.id).filter(id => value.includes(id)));

export const youtubeInput = z.object({
  url: z.string().trim().min(1).max(2048),
  name: z.string().trim().max(120).default(""),
  folder: z.string().trim().min(1).max(80).default("未分类"),
  intervalMin: z.number().int().min(15).max(10080).default(60),
  historyDays: historyDaysInput.default(365),
  youtubeSections: youtubeSectionsInput.default(["videos"]),
});
export const youtubeCursor = z.object({
  channelId: z.string().regex(/^UC[\w-]{22}$/),
  adapterVersion: z.literal(2).default(2),
  sections: youtubeSectionsInput.default(["videos"]),
  sectionIndex: z.number().int().min(0).max(2).default(0),
  completedSections: z.array(youtubeSection).max(3).default([]),
  avatarUrl: z.string().nullable().default(null),
  nextToken: z.string().max(16384).nullable().default(null),
  clientVersion: z.string().max(100).default(""),
  visitorData: z.string().max(8192).default(""),
  historyComplete: z.boolean().default(false),
  pages: z.number().int().nonnegative().default(0),
  imported: z.number().int().nonnegative().default(0),
  generation: z.number().int().nonnegative().default(0),
  recentTokens: z.array(z.string().max(16384)).max(64).default([]),
  lastFullSyncAt: z.string().nullable().default(null),
});
export type YoutubeCursor = z.infer<typeof youtubeCursor>;

export function readYoutubeCursor(value: unknown): YoutubeCursor {
  const cursor = youtubeCursor.parse(value);
  if ((value as { adapterVersion?: number } | null)?.adapterVersion !== 2) {
    // Old uploads-playlist continuations cannot be used on a channel tab.
    return { ...cursor, nextToken: null, sectionIndex: 0, completedSections: [], recentTokens: [], pages: 0, historyComplete: false };
  }
  if (!cursor.sections[cursor.sectionIndex]) throw new Error("YouTube 栏目进度无效。");
  return cursor;
}
