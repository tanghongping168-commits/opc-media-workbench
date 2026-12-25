import "dotenv/config";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { z } from "zod";
import { db } from "../src/server/db";

// Explicit local operator command. Read the requested credentials from the
// ignored local file so neither a shell argument nor the source contains them.
const database = new URL(process.env.DATABASE_URL!);
if (!["127.0.0.1", "localhost", "[::1]"].includes(database.hostname)) throw new Error("Owner changes are limited to the local workbench database.");
const inputPath = resolve(".local/owner-credentials-next.json");
const accessPath = resolve(".local/owner-access.json"), preparedPath = accessPath + ".pending";
try {
  const request = z.object({ username: z.string().regex(/^[a-z0-9_.]{3,30}$/), password: z.string().min(12).max(128) }).parse(JSON.parse(await readFile(inputPath, "utf8")));
  const access = JSON.parse(await readFile(accessPath, "utf8")) as { email: string; username?: string; password: string; url?: string };
  const existing = await db.user.findUniqueOrThrow({ where: { email: access.email }, include: { accounts: { where: { providerId: "credential" } } } });
  const credential = existing.accounts[0];
  if (existing.accounts.length !== 1 || !credential?.password || !await verifyPassword({ hash: credential.password, password: access.password })) throw new Error("The local owner access file does not match the account; no credentials were changed.");
  const baseline = { sources: await db.source.count({ where: { ownerId: existing.id } }), items: await db.contentItem.count({ where: { ownerId: existing.id } }) };
  const email = request.username + "@opc.local", passwordHash = await hashPassword(request.password);
  await writeFile(preparedPath, JSON.stringify({ url: access.url || process.env.BETTER_AUTH_URL, email, username: request.username, password: request.password, note: "Local owner credentials. Keep private; do not commit or share this file." }, null, 2), { mode: 0o600 });
  await db.$transaction(async tx => {
    const live = await tx.account.findUniqueOrThrow({ where: { id: credential.id } });
    if (live.password !== credential.password) throw new Error("Credentials changed concurrently; no change was applied.");
    await tx.user.update({ where: { id: existing.id }, data: { username: request.username, displayUsername: request.username, email, emailVerified: false } });
    await tx.account.update({ where: { id: credential.id }, data: { password: passwordHash } });
    await tx.session.deleteMany({ where: { userId: existing.id } });
  });
  await rename(preparedPath, accessPath);
  const changed = await db.account.findUniqueOrThrow({ where: { id: credential.id } });
  const newPasswordValid = await verifyPassword({ hash: changed.password!, password: request.password });
  const oldPasswordValid = access.password === request.password ? null : await verifyPassword({ hash: changed.password!, password: access.password });
  const after = { sources: await db.source.count({ where: { ownerId: existing.id } }), items: await db.contentItem.count({ where: { ownerId: existing.id } }) };
  if (!newPasswordValid || oldPasswordValid === true || baseline.sources > after.sources || baseline.items > after.items) throw new Error("Credentials changed, but verification needs attention.");
  await rm(inputPath);
  console.log(JSON.stringify({ changed: true, newPasswordVerified: newPasswordValid, oldPasswordRejected: oldPasswordValid === false, existingOwnerPreserved: true, ...after }));
} catch {
  // Do not print exception objects: validation inputs can contain passwords.
  console.error("Local owner update did not complete verification. Credentials and diagnostics were not printed.");
  process.exitCode = 1;
} finally { await db.$disconnect(); }
