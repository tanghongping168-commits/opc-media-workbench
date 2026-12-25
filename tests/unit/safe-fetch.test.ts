import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const network = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: network.lookup }));
vi.mock("node:https", () => ({ request: network.request }));
import { safeFetch } from "@/server/extraction/safe-fetch";

function respond(body: Buffer, headers: Record<string, string> = {}, status = 200) {
  network.request.mockImplementationOnce((_options, callback) => {
    const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (error: Error) => void };
    req.destroy = error => { queueMicrotask(() => req.emit("error", error)); };
    req.end = () => {
      const response = Readable.from([body]) as Readable & { statusCode: number; headers: Record<string, string> };
      response.statusCode = status; response.headers = headers;
      queueMicrotask(() => callback(response));
    };
    return req;
  });
}

beforeEach(() => { network.lookup.mockReset().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]); network.request.mockReset(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("bounded external requests", () => {
  it("cancels even while DNS has not completed", async () => {
    network.lookup.mockReturnValue(new Promise(() => {}));
    const controller = new AbortController();
    const result = safeFetch("https://example.org/feed", { signal: controller.signal });
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "JOB_CANCELLED" });
    expect(network.request).not.toHaveBeenCalled();
  });
  it("applies the total deadline to unresolved DNS", async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    network.lookup.mockReturnValue(new Promise(() => {}));
    const result = safeFetch("https://example.org/feed"); controller.abort();
    await expect(result).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(timeout).toHaveBeenCalledWith(20_000);
  });
  it("decodes a gzip response and pins its public address", async () => {
    respond(gzipSync("中文 RSS 🧠"), { "content-encoding": "gzip", "content-type": "application/rss+xml" });
    await expect(safeFetch("https://example.org/feed")).resolves.toMatchObject({ text: "中文 RSS 🧠" });
    expect(network.request.mock.calls[0][0]).toMatchObject({ hostname: "93.184.216.34", servername: "example.org", headers: { Host: "example.org" } });
  });
  it("rejects oversized decompressed data", async () => {
    respond(gzipSync("a".repeat(1000)), { "content-encoding": "gzip" });
    await expect(safeFetch("https://example.org/feed", { maxBytes: 100 })).rejects.toMatchObject({ code: "CONTENT_TOO_LARGE" });
  });
  it("rechecks addresses after every redirect", async () => {
    respond(Buffer.alloc(0), { location: "https://internal.example/secret" }, 302);
    network.lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]).mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }]);
    await expect(safeFetch("https://example.org/feed")).rejects.toMatchObject({ code: "URL_REJECTED" });
    expect(network.request).toHaveBeenCalledTimes(1);
  });
  it("never redirects provider credentials", async () => {
    respond(Buffer.alloc(0), { location: "https://other.example/api" }, 307);
    await expect(safeFetch("https://example.org/api", { method: "POST", headers: { Authorization: "Bearer test" }, body: "{}" })).rejects.toMatchObject({ code: "PROVIDER_REDIRECT_REJECTED" });
    expect(network.request).toHaveBeenCalledTimes(1);
  });
  it("strips GET credentials across origins and never restores them after a redirect back", async () => {
    respond(Buffer.alloc(0), { location: "https://other.example/collect" }, 302);
    respond(Buffer.alloc(0), { location: "https://example.org/finish" }, 302);
    respond(Buffer.from("done"));
    await safeFetch("https://example.org/api", { headers: { Cookie: "session=test", authorization: "Bearer test", "X-XSRF-TOKEN": "test", Accept: "application/json" } });
    for (const call of network.request.mock.calls.slice(1)) {
      expect(call[0].headers).not.toHaveProperty("Cookie");
      expect(call[0].headers).not.toHaveProperty("authorization");
      expect(call[0].headers).not.toHaveProperty("X-XSRF-TOKEN");
      expect(call[0].headers.Accept).toBe("application/json");
    }
  });
  it("keeps credentials only for same-origin redirects", async () => {
    respond(Buffer.alloc(0), { location: "/next" }, 302);
    respond(Buffer.from("done"));
    await safeFetch("https://example.org/api", { headers: { Cookie: "session=test" } });
    expect(network.request.mock.calls[1][0].headers.Cookie).toBe("session=test");
  });
  it("rejects malformed redirect locations without crashing the server", async () => {
    respond(Buffer.alloc(0), { location: "http://[" }, 302);
    await expect(safeFetch("https://example.org/feed")).rejects.toMatchObject({ code: "URL_REJECTED" });
  });
});
