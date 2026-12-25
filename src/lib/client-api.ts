export class ApiError extends Error {
  constructor(message: string, public code: string, public status: number, public details?: unknown) { super(message); }
}
export async function api<T = unknown>(path: string, body?: unknown, method?: string, requestKey?: string): Promise<T> {
  const response = await fetch(path, { method: method ?? (body === undefined ? "GET" : "POST"), headers: body === undefined ? undefined : { "Content-Type": "application/json", "Idempotency-Key": requestKey ?? crypto.randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error?.message || "操作未完成，请重试。", result.error?.code ?? "REQUEST_FAILED", response.status, result.error?.details);
  return result as T;
}

