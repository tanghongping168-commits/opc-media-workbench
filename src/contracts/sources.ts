import { z } from "zod";
import { historyDaysInput } from "./retention";
export const sourceInput = z.object({
  name: z.string().trim().min(1).max(120),
  url: z.url().max(2048),
  type: z.literal("rss").default("rss"),
  folder: z.string().trim().min(1).max(80).default("未分组"),
  intervalMin: z.number().int().min(15).max(10080).default(60),
  historyDays: historyDaysInput.default(365),
});
export type NormalizedItem = {
  originalUrl: string;
  title: string;
  description: string;
  author?: string;
  externalId?: string;
  publishedAt: Date | null;
  platform: string;
  metrics: {
    likes: number | null;
    views: number | null;
    comments: number | null;
    duration?: number | null;
    publishedLabel?: string;
    dateApproximate?: boolean;
    youtubeSection?: "videos" | "shorts" | "streams";
  };
  type?: "article" | "video";
  coverUrl?: string | null;
  sourceIds?: string[];
};
export const rssCapabilities = {
  supportsAuthorUpdates: true,
  supportsHistory: false,
  supportsEmbed: false,
  supportsFullText: "source_dependent",
};
