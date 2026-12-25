import { auth } from "@/server/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { apiError } from "@/server/api";
import { assertRequestOrigin, boundedJsonRequest, privateResponse } from "@/server/request-security";
const handlers = toNextJsHandler(auth);
export const GET = async (request: Request) => {
  try { return privateResponse(await handlers.GET(request)); }
  catch (error) { return apiError(error); }
};
export const POST = async (request: Request) => {
  try {
    assertRequestOrigin(request);
    return privateResponse(await handlers.POST(await boundedJsonRequest(request)));
  } catch (error) { return apiError(error); }
};

