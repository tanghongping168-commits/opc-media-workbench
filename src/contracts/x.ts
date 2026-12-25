import { z } from "zod";
import { xDesignDefaults } from "./x-design";

export const xPostKind = z.enum(["original", "quote", "reply", "repost"]);
export const xMediaKind = z.enum(["text", "photo", "video", "gif"]);
const unique = (items: string[]) => new Set(items).size === items.length;
export const xSelections = z.object({
  postKinds: z.array(xPostKind).min(1).max(4).refine(unique).default(xDesignDefaults.postKinds),
  mediaKinds: z.array(xMediaKind).min(1).max(4).refine(unique).default(xDesignDefaults.mediaKinds),
  days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(30),
  interval: z.union([z.literal(30), z.literal(60), z.literal(360), z.literal(1440)]).default(60),
});
export const xSubscriptionInput = xSelections.extend({ url: z.string().trim().min(1).max(2048) });
export const xMedia = z.object({
  id: z.string(), kind: z.enum(["photo", "video", "gif"]),
  url: z.string().nullable(), poster: z.string().nullable(),
  width: z.number().nullable(), height: z.number().nullable(), alt: z.string(),
  variants: z.array(z.object({ url: z.string(), bitrate: z.number(), width: z.number().nullable(), height: z.number().nullable() })).default([]),
});
export const xBody = z.object({
  postId: z.string().regex(/^\d+$/), url: z.string(), author: z.string(), handle: z.string(),
  avatarUrl: z.string().nullable(), text: z.string(), publishedAt: z.string().nullable(),
  links: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
  media: z.array(xMedia), truncated: z.boolean().default(false),
  stats: z.object({ likes: z.number(), comments: z.number(), reposts: z.number() }).optional(),
});
export const xPost = xBody.extend({
  kind: xPostKind, pinned: z.boolean(), quote: xBody.nullable(),
});
export type XMedia = z.infer<typeof xMedia>;
export type XBody = z.infer<typeof xBody>;
export type XPost = z.infer<typeof xPost>;
export type XSelections = z.infer<typeof xSelections>;
export type XProfile = { handle: string; name: string; avatarUrl: string | null; url: string };
export type XPublicPage = { profile: XProfile; posts: XPost[]; coverage: "public_page" | "authenticated_timeline" | "weibo_session"; fetchedAt: string; history?: { nextCursor: string | null; pageCount: number; stopReason: "batch_limit" | "time_window" | "platform_end" } };
export type XSourceView = XProfile & XSelections & {
  id: string; status: string; lastError: string | null; lastSuccessAt: string | null;
  rawCount: number; matchedCount: number; postCount: number;
  coverage: XPublicPage["coverage"]; historyPending: boolean; historyPages: number;
  platform?: "x" | "weibo"; folder?: string; health?: string;
};
export type XPostView = XPost & { id: string; sourceIds: string[]; saved: boolean; later: boolean; read: boolean; platform?: "x" | "weibo" };
export type XFeed = { posts: XPostView[]; sources: XSourceView[] };

export function xKinds(post: Pick<XPost, "media" | "quote">): z.infer<typeof xMediaKind>[] {
  const media = [...post.media, ...(post.quote?.media || [])];
  return media.length ? [...new Set(media.map(item => item.kind))] : ["text" as const];
}
export function xMatches(post: XPost, settings: XSelections, now = new Date()) {
  return settings.postKinds.includes(post.kind)
    && xKinds(post).some(kind => settings.mediaKinds.includes(kind))
    && (!post.publishedAt || new Date(post.publishedAt).getTime() >= now.getTime() - settings.days * 86400000);
}
