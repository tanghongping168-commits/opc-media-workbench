import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { GET as feed } from "@/app/api/posts/route";
let owner: string, oldSession: string;
const identity = (response: Response) => response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw new Error("Isolated database required.");
  const created = await createAuth(true).api.signUpEmail({ body: { email: "username-owner@example.test", password: "old-test-password-123", name: "Username owner", username: "owner_before" }, asResponse: true });
  expect(created.status).toBe(200);
  owner = (await created.json()).user.id;
  oldSession = identity(created);
  await db.source.create({ data: { ownerId: owner, name: "保留的订阅", url: "https://example.test/username-feed", type: "rss", capabilities: {} } });
});
afterAll(async () => { await db.$disconnect(); });
describe("Username sign-in for the existing owner", () => {
  it("authenticates a renamed owner with the new password and invalidates revoked sessions", async () => {
    const password = "new-test-password-456";
    await db.$transaction(async tx => {
      await tx.user.update({ where: { id: owner }, data: { username: "owner_after", displayUsername: "owner_after", email: "owner-after@example.test" } });
      await tx.account.updateMany({ where: { userId: owner, providerId: "credential" }, data: { password: await hashPassword(password) } });
      await tx.session.deleteMany({ where: { userId: owner } });
    });
    const auth = createAuth();
    const signed = await auth.api.signInUsername({ body: { username: "owner_after", password }, asResponse: true });
    expect(signed.status).toBe(200);
    expect((await signed.json()).user.id).toBe(owner);
    const response = await feed(new Request("http://127.0.0.1:3000/api/posts", { headers: { cookie: identity(signed) } }));
    expect(response.status).toBe(200);
    expect((await feed(new Request("http://127.0.0.1:3000/api/posts", { headers: { cookie: oldSession } }))).status).toBe(401);
    const wrong = await auth.api.signInUsername({ body: { username: "owner_after", password: "old-test-password-123" }, asResponse: true });
    expect(wrong.status).toBe(401);
    expect(await db.source.count({ where: { ownerId: owner } })).toBe(1);
    expect((await auth.api.signInEmail({ body: { email: "owner-after@example.test", password }, asResponse: true })).status).toBe(200);
  });
});
