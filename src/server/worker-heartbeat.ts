import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localStateDirectory } from "./local-state";

function databaseIdentity() {
  const database = new URL(process.env.DATABASE_URL!);
  const target = [database.hostname, database.port || "5432", database.pathname, database.searchParams.get("schema")];
  return createHash("sha256").update(JSON.stringify(target)).digest("hex");
}

export async function writeWorkerHeartbeat() {
  const directory = localStateDirectory();
  const record = join(directory, "worker-heartbeat.json");
  const temporary = `${record}.${process.pid}.tmp`;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, JSON.stringify({ at: Date.now(), database: databaseIdentity() }), { mode: 0o600 });
    await rename(temporary, record);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readWorkerHealth() {
  try {
    const record = JSON.parse(await readFile(join(localStateDirectory(), "worker-heartbeat.json"), "utf8"));
    if (record.database !== databaseIdentity() || typeof record.at !== "number" || !Number.isFinite(record.at)) return { ok: false, ageSeconds: null };
    const age = Date.now() - record.at;
    return { ok: age >= 0 && age <= 90_000, ageSeconds: Math.round(age / 1000) };
  } catch { return { ok: false, ageSeconds: null }; }
}
