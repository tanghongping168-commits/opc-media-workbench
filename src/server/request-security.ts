import { DomainError } from "./errors";
import { MAX_REQUEST_BYTES } from "@/contracts/request-limits";
export { MAX_REQUEST_BYTES } from "@/contracts/request-limits";

class JsonRequest extends Request {
  async json() {
    try { return await super.json(); }
    catch (error) {
      if (error instanceof SyntaxError) throw new DomainError("INVALID_JSON", "请求内容不是有效 JSON。", 400);
      throw error;
    }
  }
}

export function assertRequestOrigin(request: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const expected = new URL(process.env.BETTER_AUTH_URL!).origin;
  // Every write is a same-origin browser request or an explicit API call from a trusted client.
  if (request.headers.get("origin") !== expected) {
    throw new DomainError("ORIGIN_REJECTED", "请求来源不匹配。", 403);
  }
}

export async function boundedJsonRequest(request: Request) {
  if (request instanceof JsonRequest) return request;
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_REQUEST_BYTES)) {
    throw new DomainError("PAYLOAD_TOO_LARGE", "请求内容过大。", 413);
  }
  // Next wraps route Requests in a proxy. Passing that proxy to Undici's Request
  // constructor fails its private-field checks; rebuild from public fields instead.
  const headers = new Headers(request.headers);
  const init = { method: request.method, headers, signal: request.signal };
  const emptyRequest = () => {
    // An empty action such as sign-out has no JSON representation to parse.
    headers.delete("content-type");
    return new JsonRequest(request.url, init);
  };
  if (!request.body) return emptyRequest();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  const aborted = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", aborted, { once: true });
  try {
    // Count bytes while reading; Content-Length is optional and cannot be trusted.
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_REQUEST_BYTES) throw new DomainError("PAYLOAD_TOO_LARGE", "请求内容过大。", 413);
      chunks.push(chunk.value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (signal.aborted) throw new DomainError("REQUEST_TIMEOUT", "读取请求超时或已取消。", 408);
    throw error;
  } finally {
    signal.removeEventListener("abort", aborted);
    reader.releaseLock();
  }
  if (!size) return emptyRequest();
  const type = headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new DomainError("CONTENT_TYPE_UNSUPPORTED", "请求须使用 JSON 格式。", 415);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new DomainError("INVALID_JSON", "请求内容不是有效 JSON。", 400); }
  return new JsonRequest(request.url, { ...init, body: bytes.buffer });
}

export function privateResponse(response: Response) {
  const directives = response.headers.get("Cache-Control")?.toLowerCase().split(",").map(value => value.trim()) ?? [];
  const privateCache = directives.includes("private") && !directives.some(value => /^(public|s-maxage)(?:=|$)/.test(value));
  if (!privateCache || response.headers.has("Set-Cookie")) response.headers.set("Cache-Control", "private, no-store");
  const vary = response.headers.get("Vary");
  if (!vary?.split(",").some(value => value.trim().toLowerCase() === "cookie")) {
    response.headers.set("Vary", vary ? vary + ", Cookie" : "Cookie");
  }
  return response;
}
