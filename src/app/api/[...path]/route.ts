import { endpoint } from "@/server/api";
import { workspace } from "@/server/services/workspace";
export const runtime = "nodejs";
const handler = endpoint((request, ownerId) =>
  workspace(
    request,
    ownerId,
    new URL(request.url).pathname.split("/").filter(Boolean).slice(1),
  ),
);
export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
