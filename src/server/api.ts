import { NextResponse } from "next/server";
import { auth } from "./auth";
import { DomainError, serializeError } from "./errors";
import { assertRequestOrigin, boundedJsonRequest, privateResponse } from "./request-security";

export function apiError(error: unknown) {
  if (error instanceof Error && error.name === "ZodError") {
    return privateResponse(NextResponse.json({ error: { code: "VALIDATION_FAILED", message: "请检查输入内容。", retryable: false } }, { status: 400 }));
  }
  const result = serializeError(error);
  return privateResponse(NextResponse.json({ error: result.error }, { status: result.status }));
}

export function endpoint(handler: (request: Request, ownerId: string) => Promise<unknown>) {
  return async (request: Request) => {
    try {
      assertRequestOrigin(request);
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session) throw new DomainError("UNAUTHORIZED", "请先登录工作台。", 401);
      const bounded = await boundedJsonRequest(request);
      const result = await handler(bounded, session.user.id);
      return privateResponse(result instanceof Response ? result : NextResponse.json(result));
    } catch (error) { return apiError(error); }
  };
}

