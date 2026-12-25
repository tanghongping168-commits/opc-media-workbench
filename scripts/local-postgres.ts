import "dotenv/config";
import { existsSync, mkdirSync, symlinkSync, writeFileSync, unlinkSync, readFileSync } from "node:fs";
import { resolve, join, parse, dirname, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { Client } from "pg";
const run = promisify(execFile), url = new URL(process.env.DATABASE_URL!);
if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Local development database requires loopback host.");
const port = Number(url.port), user = decodeURIComponent(url.username), password = decodeURIComponent(url.password), name = url.pathname.slice(1);
if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid local database configuration");
mkdirSync(resolve(".local"), { recursive: true });
let stopDatabase: () => Promise<void>;
let databaseDir: string;
if (process.platform === "win32") {
  // Native PostgreSQL on Windows cannot initialise below a path containing Chinese characters.
  // Expose the registry-provided native files through an ASCII junction; keep project source in place.
  const project = createHash("sha256").update(resolve(".")).digest("hex").slice(0, 12);
  // A project-folder move must keep using the existing database rather than initialise an empty cluster.
  const locationFile = resolve(".local/postgres-location.json");
  const recorded = existsSync(locationFile) ? JSON.parse(readFileSync(locationFile, "utf8")) : null;
  if (recorded && (recorded.port !== port || typeof recorded.databaseDir !== "string" || basename(recorded.databaseDir) !== "data-" + port || !existsSync(join(recorded.databaseDir, "PG_VERSION")))) throw new Error("Recorded PostgreSQL location is unavailable or does not match the configured port; refusing to create an empty replacement database.");
  const runtime = resolve(process.env.OPC_LOCAL_PG_ROOT || (recorded ? dirname(recorded.databaseDir) : join(parse(resolve(".")).root, "opc-runtime", project)));
  if (!/^[\x20-\x7e]+$/.test(runtime)) throw new Error("OPC_LOCAL_PG_ROOT must be an ASCII path on Windows.");
  const require = createRequire(import.meta.url);
  mkdirSync(runtime, { recursive: true });
  const nativeSource = resolve(dirname(require.resolve("@embedded-postgres/windows-x64")), "../native");
  // A project move or a binary upgrade must not leave an older native junction in use.
  const binaryKey = createHash("sha256").update(nativeSource).update(readFileSync(join(nativeSource, "../package.json"))).digest("hex").slice(0, 12);
  const native = join(runtime, "native-" + binaryKey);
  if (!existsSync(native)) symlinkSync(nativeSource, native, "junction");
  databaseDir = join(runtime, "data-" + port);
  const binary = (file: string) => join(native, "bin", file + ".exe");
  const options = { windowsHide: true, timeout: 30_000, maxBuffer: 2_000_000 };
  if (!existsSync(join(databaseDir, "PG_VERSION"))) {
    const pwfile = join(runtime, "init-password-" + randomUUID());
    writeFileSync(pwfile, password + "\n", { mode: 0o600, flag: "wx" });
    try { await run(binary("initdb"), ["-D", databaseDir, "--auth=scram-sha-256", "--username=" + user, "--pwfile=" + pwfile, "--encoding=UTF8", "--locale=C"], options); }
    finally { unlinkSync(pwfile); }
  }
  await run(binary("pg_ctl"), ["start", "-D", databaseDir, "-l", join(runtime, "postgres-" + port + ".log"), "-w", "-o", "-p " + port + " -h 127.0.0.1"], options);
  stopDatabase = async () => { await run(binary("pg_ctl"), ["stop", "-D", databaseDir, "-m", "fast", "-w"], options); };
} else {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  databaseDir = resolve(".local/postgres");
  const pg = new EmbeddedPostgres({ databaseDir, user, password, port, persistent: true, authMethod: "scram-sha-256", initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], onLog: () => {}, onError: (m: unknown) => console.error(String(m)) });
  if (!existsSync(join(databaseDir, "PG_VERSION"))) await pg.initialise();
  await pg.start(); stopDatabase = () => pg.stop();
}
writeFileSync(resolve(".local/postgres-location.json"), JSON.stringify({ databaseDir, port }, null, 2));
const client = new Client({ host: "127.0.0.1", port, user, password, database: "postgres" });
await client.connect();
if (!(await client.query("SELECT 1 FROM pg_database WHERE datname=$1", [name])).rowCount) await client.query('CREATE DATABASE "' + name + '"');
await client.end();
console.log("Local PostgreSQL ready on 127.0.0.1:" + port + "; persistent data: " + databaseDir);
let stopped = false;
async function stop() { if (stopped) return; stopped = true; await stopDatabase(); process.exit(0); }
process.on("SIGINT", stop); process.on("SIGTERM", stop);
setInterval(() => {}, 60_000);

