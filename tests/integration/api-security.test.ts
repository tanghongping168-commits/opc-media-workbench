import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { GET, PATCH } from "@/app/api/[...path]/route";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { MAX_REQUEST_BYTES } from "@/server/request-security";

let cookie: string, ownerId: string;
const origin = "http://127.0.0.1:3000";
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  const created = await createAuth(true).api.signUpEmail({ body: { email: "security-owner@example.test", password: "security-test-password-123", name: "Security owner" }, asResponse: true });
  ownerId = (await created.json()).user.id;
  cookie = created.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
});
afterAll(async () => db.$disconnect());
function write(body?: string, headers: Record<string, string> = {}) {
  return new Request(origin + "/api/preferences", { method: "PATCH", headers: { cookie, origin, "content-type": "application/json", ...headers }, body });
}
describe("authenticated API security boundaries", () => {
  it("requires authentication and disallows shared caching even for errors", async () => {
    const denied = await GET(new Request(origin + "/api/preferences"));
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    const allowed = await GET(new Request(origin + "/api/preferences", { headers: { cookie } }));
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(allowed.headers.get("vary")).toContain("Cookie");
    expect((await allowed.json()).readerWidth).toBe(720);
    expect(await db.preference.findUnique({ where: { ownerId } })).toBeNull();
  });
  it("blocks foreign origins and non-JSON writes before changing preferences", async () => {
    expect((await PATCH(write('{"theme":"light"}', { origin: "https://foreign.example" }))).status).toBe(403);
    expect((await PATCH(write('{"theme":"light"}', { "content-type": "text/plain" }))).status).toBe(415);
    expect((await PATCH(write('{"theme":"dark"}'))).status).toBe(200);
  });
  it("returns 400 for malformed/missing JSON and 413 for oversized JSON", async () => {
    expect((await PATCH(write("{"))).status).toBe(400);
    expect((await PATCH(write())).status).toBe(400);
    expect((await PATCH(write(JSON.stringify({ value: "a".repeat(MAX_REQUEST_BYTES) })))).status).toBe(413);
  });
  it("bounds unauthenticated auth requests and keeps public signup disabled", async () => {
    const call = (body: string, path = "sign-in/email") => authPost(new Request(origin + "/api/auth/" + path, { method: "POST", headers: { origin, "content-type": "application/json" }, body }));
    const oversized = await call(JSON.stringify({ email: "a".repeat(MAX_REQUEST_BYTES) }));
    expect(oversized.status).toBe(413);
    const malformed = await call("{");
    expect(malformed.status).toBe(400);
    const signup = await call(JSON.stringify({ email: "intruder@example.test", password: "a-valid-password-123", name: "Intruder" }), "sign-up/email");
    expect(signup.status).toBe(400);
    expect(await db.user.count({ where: { email: "intruder@example.test" } })).toBe(0);
  });
});
