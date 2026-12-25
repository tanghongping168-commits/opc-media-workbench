export class DomainError extends Error {
  constructor(public code: string, message: string, public status = 400, public details?: unknown) { super(message); }
}
export function serializeError(e: unknown) {
  if (e instanceof DomainError) return { error: { code: e.code, message: e.message, retryable: e.status >= 500, ...(e.details === undefined ? {} : { details: e.details }) }, status: e.status };
  return { error: { code: "INTERNAL_ERROR", message: "操作未完成，请稍后重试。", retryable: true }, status: 500 };
}

