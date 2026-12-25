import "dotenv/config";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { Client } from "pg";
// This server is explicitly isolated from the owner's database and local browser profile.
const path = resolve(".local/acceptance-access.json");
let access: { databaseUrl: string; url: string; email: string; password: string; secret: string };
if (existsSync(path)) access = JSON.parse(readFileSync(path, "utf8"));
else {
  const url = new URL(process.env.DATABASE_URL!);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Acceptance setup requires a local PostgreSQL server.");
  const name = "opc_acceptance_" + Date.now(); url.pathname = "/postgres";
  const admin = new Client({ connectionString: url.toString() }); await admin.connect();
  try { await admin.query('CREATE DATABASE "' + name + '"'); } finally { await admin.end(); }
  url.pathname = "/" + name;
  access = { databaseUrl: url.toString(), url: "http://127.0.0.1:3001", email: "acceptance@opc.test", password: randomBytes(24).toString("base64url"), secret: randomBytes(48).toString("base64url") };
  mkdirSync(resolve(".local"), { recursive: true }); writeFileSync(path, JSON.stringify(access, null, 2), { flag: "wx", mode: 0o600 });
}
const testDatabase = new URL(access.databaseUrl);
if (!["127.0.0.1", "localhost", "[::1]"].includes(testDatabase.hostname) || !/^\/opc_acceptance_\d+$/.test(testDatabase.pathname) || access.url !== "http://127.0.0.1:3001") {
  throw new Error("Refusing a database or URL outside the local acceptance namespace.");
}
Object.assign(process.env, { DATABASE_URL: access.databaseUrl, BETTER_AUTH_URL: access.url, BETTER_AUTH_SECRET: access.secret, OPC_STATE_DIR: resolve(".local/acceptance-runtime"), OPC_HOST: "127.0.0.1", OPC_TRUSTED_PROXY: "0" });
const migration = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: process.env, stdio: "inherit", windowsHide: true });
if (migration.status !== 0) throw new Error("Acceptance database migration failed.");
const { db } = await import("../src/server/db");
const { createAuth } = await import("../src/server/auth");
if (!await db.user.count()) { const created = await createAuth(true).api.signUpEmail({ body: { email: access.email, password: access.password, name: "功能验收专用账号" } }); await db.preference.create({ data: { ownerId: created.user.id } }); }
await db.$disconnect();
const children = [spawn(process.execPath, ["scripts/start.mjs"], { env: { ...process.env, PORT: "3001" }, stdio: "inherit", windowsHide: true })];
if (process.argv.includes("--worker")) children.push(spawn(process.execPath, ["--import", "tsx", "worker/index.ts"], { env: process.env, stdio: "inherit", windowsHide: true }));
console.log("Isolated acceptance server starting at " + access.url + "; private credentials: " + path);
function stop() { for (const child of children) child.kill(); }
process.on("SIGINT", stop); process.on("SIGTERM", stop);
for (const child of children) child.on("error", error => { console.error(error.message); stop(); process.exitCode = 1; });
