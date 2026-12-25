import { endpoint } from "@/server/api";
import { xSubscriptionInput } from "@/contracts/x";
import { addPostSubscription } from "@/server/x-reader";
export const POST = endpoint(async (request, ownerId) => addPostSubscription(ownerId, xSubscriptionInput.parse(await request.json()), request.signal));
