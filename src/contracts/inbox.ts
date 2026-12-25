import { z } from "zod";

export const inboxQueues = ["later", "unread"] as const;
export const inboxContentTypes = ["article", "video", "post"] as const;
export const inboxRuleKinds = ["foldTitle", "pinAuthor"] as const;
export const MAX_INBOX_SETTINGS = 20;
export const INBOX_PAGE_SIZE = 30;

const id = z.string().trim().min(1).max(128);
const name = z.string().trim().min(1).max(60);
const rule = z.object({ kind: z.enum(inboxRuleKinds), text: z.string().trim().min(1).max(120) });

export const inboxFilter = z.object({
  queue: z.enum(inboxQueues),
  type: z.enum(inboxContentTypes).optional(),
  sourceId: id.optional(),
  showFolded: z.boolean().optional(),
});
export const inboxSettings = z.object({
  filters: z.array(z.object({ id, name, filter: inboxFilter })).max(MAX_INBOX_SETTINGS).default([]),
  rules: z.array(rule.extend({ id, enabled: z.boolean() })).max(MAX_INBOX_SETTINGS).default([]),
});
export const inboxSettingsChange = z.discriminatedUnion("action", [
  z.object({ action: z.literal("saveFilter"), name, filter: inboxFilter }),
  z.object({ action: z.literal("removeFilter"), id }),
  z.object({ action: z.literal("addRule"), rule }),
  z.object({ action: z.literal("removeRule"), id }),
  z.object({ action: z.literal("enableRule"), id, enabled: z.boolean() }),
]);
export const inboxBatch = z.object({
  ids: z.array(id).min(1).max(INBOX_PAGE_SIZE),
  action: z.enum(["read", "unread", "addLater", "removeLater"]),
});

export type InboxFilter = z.infer<typeof inboxFilter>;
export type InboxSettings = z.infer<typeof inboxSettings>;
export type InboxSettingsChange = z.infer<typeof inboxSettingsChange>;
export type InboxBatch = z.infer<typeof inboxBatch>;
export type InboxSource = { id: string; name: string; type: string };
export type InboxItem = {
  id: string;
  type: string;
  platform: string;
  title: string;
  author: string | null;
  publishedAt: string | null;
  sourceNames: string[];
  read: boolean;
  pinned: boolean;
};
export type InboxPageData = {
  items: InboxItem[];
  total: number;
  pages: number;
  foldedCount: number;
};
