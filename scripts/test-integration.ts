import "dotenv/config";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { Client } from "pg";

// An isolated database prevents integration fixtures from touching the owner's workbench.
const source = new URL(process.env.DATABASE_URL!);
if (!["127.0.0.1", "localhost", "[::1]"].includes(source.hostname)) throw new Error("Integration runner requires a local database.");
const name = "opc_test_" + Date.now() + "_" + randomBytes(4).toString("hex");
source.pathname = "/postgres";
const admin = new Client({ connectionString: source.toString() });
await admin.connect();
await admin.query('CREATE DATABASE "' + name + '"');
source.pathname = "/" + name;
const env = { ...process.env, DATABASE_URL: source.toString(), OPC_TEST_DATABASE: name, BETTER_AUTH_URL: "http://127.0.0.1:3000", BETTER_AUTH_SECRET: randomBytes(48).toString("base64url") };
let successful = false;
try {
  const migration = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env, stdio: "inherit", windowsHide: true });
  if (migration.status !== 0) throw new Error("Test database migration failed.");
  const tests = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "tests/integration"], { env, stdio: "inherit", windowsHide: true });
  successful = tests.status === 0;
  process.exitCode = tests.status ?? 1;
} finally {
  if (successful && /^opc_test_\d+_[a-f0-9]{8}$/.test(name)) await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
  else console.log("Isolated test database retained for diagnosis: " + name);
  await admin.end();
}
