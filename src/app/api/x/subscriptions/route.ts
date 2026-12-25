import { endpoint } from "@/server/api";
import { xSubscriptionInput } from "@/contracts/x";
import { addXSubscription } from "@/server/x-reader";
export const POST = endpoint(async (request, ownerId) => addXSubscription(ownerId, xSubscriptionInput.parse(await request.json()), request.signal));
