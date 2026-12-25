import { z } from "zod";
import { DomainError } from "../errors";
import type { Tx } from "../jobs";
import { boundedJsonRequest } from "../request-security";
export const notFound = () =>
  new DomainError("NOT_FOUND", "内容不存在或已移除。", 404);
export async function input<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  const text = await (await boundedJsonRequest(request)).text();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DomainError("INVALID_JSON", "请求内容不是有效 JSON。", 400);
  }
  return schema.parse(value);
}
export async function lockOwner(tx: Tx, ownerId: string, domain: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ownerId + ":" + domain}))`;
}
