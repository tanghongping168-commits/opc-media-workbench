import { subscriptionTransferInput, transferFormat } from "@/contracts/subscription-transfer";
import { endpoint } from "@/server/api";
import { input } from "@/server/services/common";
import { exportSubscriptions, transferSubscriptions } from "@/server/services/subscription-transfer";

export const GET = endpoint(async (request, ownerId) => {
  const format = transferFormat.parse(new URL(request.url).searchParams.get("format"));
  return new Response(await exportSubscriptions(ownerId, format), {
    headers: {
      "Content-Type": format === "opml" ? "text/x-opml; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="opc-subscriptions.${format}"`,
    },
  });
});
export const POST = endpoint(async (request, ownerId) => transferSubscriptions(ownerId, await input(request, subscriptionTransferInput)));
