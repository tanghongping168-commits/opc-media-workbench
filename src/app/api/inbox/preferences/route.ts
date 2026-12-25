import { inboxSettingsChange } from "@/contracts/inbox";
import { endpoint } from "@/server/api";
import { input } from "@/server/services/common";
import { getInboxPreferences, updateInboxPreferences } from "@/server/services/inbox";

export const GET = endpoint(async (_request, ownerId) => getInboxPreferences(ownerId));
export const PATCH = endpoint(async (request, ownerId) => updateInboxPreferences(ownerId, await input(request, inboxSettingsChange)));
