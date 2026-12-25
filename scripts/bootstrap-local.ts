import "dotenv/config";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createAuth } from "../src/server/auth";
import { db } from "../src/server/db";
const url = new URL(process.env.DATABASE_URL!);
if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Automatic owner setup is limited to local development databases.");
const path = resolve(".local/owner-access.json");
try {
  if (await db.user.count()) { console.log(existsSync(path) ? "Existing local owner preserved. Access file: " + path : "An owner already exists; use its existing credentials. No password was changed."); }
  else {
    if (existsSync(path)) throw new Error("An access file already exists; inspect it before setting up a new database owner.");
    const email = "owner@opc.local", password = randomBytes(24).toString("base64url");
    const result = await createAuth(true).api.signUpEmail({ body: { email, password, name: "我的工作台" } });
    await db.preference.upsert({ where: { ownerId: result.user.id }, create: { ownerId: result.user.id }, update: {} });
    mkdirSync(resolve(".local"), { recursive: true });
    writeFileSync(path, JSON.stringify({ url: process.env.BETTER_AUTH_URL, email, password, note: "Local owner credentials. Keep private; do not commit or share this file." }, null, 2), { flag: "wx", mode: 0o600 });
    console.log("Local owner created without sample data. Credentials saved privately: " + path);
  }
} finally { await db.$disconnect(); }
