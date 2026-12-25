import { z } from "zod";
import { endpoint } from "@/server/api";
import { inboxBatch, inboxFilter } from "@/contracts/inbox";
import { getInbox, updateInboxItems } from "@/server/services/inbox";
import { input } from "@/server/services/common";

export const GET = endpoint(async (request, ownerId) => {
  const query = new URL(request.url).searchParams;
  const filter = inboxFilter.parse({
    queue: query.get("queue") ?? "later",
    type: query.get("type") ?? undefined,
    sourceId: query.get("sourceId") ?? undefined,
    showFolded: query.get("showFolded") === "1",
  });
  const page = z.coerce.number().int().min(1).max(100000).parse(query.get("page") ?? 1);
  return getInbox(ownerId, filter, page);
});

export const PATCH = endpoint(async (request, ownerId) => updateInboxItems(ownerId, await input(request, inboxBatch)));
