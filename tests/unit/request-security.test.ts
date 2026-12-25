import { afterEach, describe, expect, it, vi } from "vitest";
import { assertRequestOrigin, boundedJsonRequest, MAX_REQUEST_BYTES, privateResponse } from "@/server/request-security";
import { authConfiguration } from "@/server/auth-configuration";

afterEach(() => vi.unstubAllEnvs());
const post = (body: BodyInit, headers: HeadersInit = { "content-type": "application/json" }) =>
  new Request("http://127.0.0.1:3000/api/preferences", { method: "POST", headers, body, duplex: "half" } as RequestInit);

describe("request boundary", () => {
  it("rejects declared and chunked oversized bodies before application handlers run", async () => {
    await expect(boundedJsonRequest(post("{}", { "content-length": String(MAX_REQUEST_BYTES + 1) }))).rejects.toMatchObject({ status: 413 });
    const cancelled = vi.fn();
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(MAX_REQUEST_BYTES));
      controller.enqueue(new Uint8Array(1));
    }, cancel: cancelled });
    await expect(boundedJsonRequest(post(stream))).rejects.toMatchObject({ status: 413 });
    expect(cancelled).toHaveBeenCalled();
  });
  it("bounds UTF-8 bytes and handles JSON errors consistently", async () => {
    await expect(boundedJsonRequest(post(JSON.stringify("中".repeat(MAX_REQUEST_BYTES / 2))))).rejects.toMatchObject({ status: 413 });
    await expect(boundedJsonRequest(post("{"))).rejects.toMatchObject({ code: "INVALID_JSON", status: 400 });
    await expect(boundedJsonRequest(post("{}", { "content-type": "text/plain" }))).rejects.toMatchObject({ status: 415 });
    expect(await (await boundedJsonRequest(post('{"ok":true}'))).json()).toEqual({ ok: true });
    const empty = await boundedJsonRequest(post(""));
    expect(await empty.text()).toBe("");
    expect(empty.headers.has("content-type")).toBe(false);
  });
  it("cancels a stalled request when its deadline expires", async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timeout.signal);
    const pending = boundedJsonRequest(post(new ReadableStream()));
    timeout.abort();
    await expect(pending).rejects.toMatchObject({ status: 408 });
    vi.restoreAllMocks();
  });
  it("supports Next's proxied requests without passing proxies into Undici", async () => {
    const request = post('{"ok":true}');
    const proxied = new Proxy(request, { get: (target, key) => Reflect.get(target, key, target) });
    const bounded = await boundedJsonRequest(proxied);
    expect(await bounded.json()).toEqual({ ok: true });
  });
  it("rejects cross-origin and same-site sibling writes, including missing Origin", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://reader.example");
    const cases: HeadersInit[] = [{ origin: "https://other.example" }, { origin: "null" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }, {}];
    for (const headers of cases) {
      expect(() => assertRequestOrigin(post("{}", headers))).toThrow("请求来源不匹配");
    }
    expect(() => assertRequestOrigin(post("{}", { origin: "https://reader.example" }))).not.toThrow();
  });
  it("prevents shared caching and preserves explicit private media caching", () => {
    const response = privateResponse(Response.json({ secret: "private" }, { headers: { Vary: "Accept-Encoding" } }));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Accept-Encoding, Cookie");
    const media = privateResponse(new Response("image", { headers: { "Cache-Control": "private, max-age=120", Vary: "Cookie" } }));
    expect(media.headers.get("cache-control")).toBe("private, max-age=120");
    expect(media.headers.get("vary")).toBe("Cookie");
    const publicCache = privateResponse(new Response("article", { headers: { "Cache-Control": "public, max-age=120" } }));
    expect(publicCache.headers.get("cache-control")).toBe("private, no-store");
    const login = privateResponse(new Response(null, { headers: { "Cache-Control": "private, max-age=60", "Set-Cookie": "session=test" } }));
    expect(login.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("authentication deployment configuration", () => {
  const secret = "a-unique-test-value-" + "x".repeat(40);
  it("fails closed for missing or example secrets and insecure public origins", () => {
    for (const value of [undefined, "short", "GENERATE_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS"]) {
      expect(() => authConfiguration({ BETTER_AUTH_URL: "https://reader.example", BETTER_AUTH_SECRET: value })).toThrow("BETTER_AUTH_SECRET");
    }
    for (const url of ["http://reader.example", "https://user:pass@reader.example", "https://reader.example/login", "invalid"]) {
      expect(() => authConfiguration({ BETTER_AUTH_URL: url, BETTER_AUTH_SECRET: secret })).toThrow("BETTER_AUTH_URL");
    }
  });
  it("uses Secure cookies for HTTPS and supports production localhost HTTP", () => {
    expect(authConfiguration({ BETTER_AUTH_URL: "https://reader.example", BETTER_AUTH_SECRET: secret }).secureCookies).toBe(true);
    expect(authConfiguration({ BETTER_AUTH_URL: "http://127.0.0.1:3000", BETTER_AUTH_SECRET: secret, NODE_ENV: "production" }).secureCookies).toBe(false);
  });
  it("only enables the dedicated proxy IP header when configured", () => {
    const env = { BETTER_AUTH_URL: "https://reader.example", BETTER_AUTH_SECRET: secret };
    expect(authConfiguration(env).ipAddressHeaders).toEqual([]);
    expect(authConfiguration({ ...env, OPC_TRUSTED_PROXY: "1" }).ipAddressHeaders).toEqual(["x-opc-client-ip"]);
  });
});
