import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const path = resolve(".env");
if (existsSync(path)) { console.log("Existing .env preserved."); process.exit(0); }
const password = randomBytes(24).toString("hex");
writeFileSync(path, [
  "DATABASE_URL=postgresql://opc:" + password + "@127.0.0.1:55432/opc",
  "BETTER_AUTH_URL=http://127.0.0.1:3000",
  "BETTER_AUTH_SECRET=" + randomBytes(48).toString("base64url"),
  "OPC_ENCRYPTION_KEY=" + randomBytes(32).toString("base64"),
  "WORKER_CONCURRENCY=2",
].join("\n") + "\n", { mode: 0o600 });
console.log("Local database and encryption secrets generated in ignored .env. No owner created; run db:seed with OPC_BOOTSTRAP_EMAIL/PASSWORD.");

