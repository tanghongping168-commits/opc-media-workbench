import { z } from "zod";
import { historyDaysInput } from "./retention";
import { xMediaKind, xPostKind } from "./x";
import { youtubeSectionsInput } from "./youtube";

export const transferFormat = z.enum(["opml", "json"]);
export const portablePlatform = z.enum(["rss", "bilibili", "douyin", "youtube", "x", "weibo"]);
export const portableSubscription = z.strictObject({
  type: portablePlatform,
  url: z.string().trim().min(1).max(2048),
  name: z.string().trim().max(120).optional(),
  folder: z.string().trim().max(80).optional(),
  intervalMin: z.number().int().min(15).max(10080).optional(),
  historyDays: historyDaysInput.optional(),
  status: z.enum(["active", "paused"]).optional(),
  youtubeSections: youtubeSectionsInput.optional(),
  postKinds: z.array(xPostKind).min(1).max(4).optional(),
  mediaKinds: z.array(xMediaKind).min(1).max(4).optional(),
});

export const maxTransferEntries = 1000;
const transferEntries = z.array(z.unknown()).max(maxTransferEntries);
export const portableSubscriptionDocument = z.strictObject({
  version: z.literal(1),
  subscriptions: transferEntries,
});
export const subscriptionTransferInput = z.strictObject({
  format: transferFormat,
  mode: z.enum(["preview", "import"]),
  entries: transferEntries,
});

export type TransferFormat = z.infer<typeof transferFormat>;
export type PortableSubscription = z.infer<typeof portableSubscription>;
export type SubscriptionTransferInput = z.infer<typeof subscriptionTransferInput>;
export type TransferRow =
  | { line: number; state: "invalid"; message: string }
  | {
      line: number;
      state: "ready" | "duplicate" | "imported";
      name: string;
      url: string;
      folder: string;
      intervalMin: number;
      paused: boolean;
      message?: string;
    };
