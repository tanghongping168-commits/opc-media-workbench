import "dotenv/config";
import { spawn } from "node:child_process";
import { openSync, closeSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createConnection } from "node:net";

// Detached, hidden children keep the local workbench running when a chat ends.
const root = resolve("."), local = resolve(".local");
mkdirSync(local, { recursive: true });
const recordPath = resolve(local, "service-pids.json");
const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, "utf8")) : { projectRoot: root };
function listening(port) {
  return new Promise(resolveResult => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(1000);
    const done = value => { socket.destroy(); resolveResult(value); };
    socket.once("connect", () => done(true)); socket.once("error", () => done(false)); socket.once("timeout", () => done(false));
  });
}
function start(name, args) {
  const stdout = openSync(resolve(local, name + ".out.log"), "a"), stderr = openSync(resolve(local, name + ".err.log"), "a");
  try {
    const child = spawn(process.execPath, args, { cwd: root, detached: true, windowsHide: true, env: { ...process.env }, stdio: ["ignore", stdout, stderr] });
    child.unref(); return child.pid;
  } finally { closeSync(stdout); closeSync(stderr); }
}
async function waitPort(port) {
  for (let n = 0; n < 60; n++) { if (await listening(port)) return; await new Promise(resolveWait => setTimeout(resolveWait, 500)); }
  throw new Error("Local service did not start on port " + port + "; see .local service logs.");
}
const database = new URL(process.env.DATABASE_URL);
if (!["127.0.0.1", "localhost"].includes(database.hostname)) throw new Error("Local services require a local database.");
const databasePort = Number(database.port);
if (!await listening(databasePort)) { record.databasePid = start("database", ["--import", "tsx", "scripts/local-postgres.ts"]); await waitPort(databasePort); }
if (!await listening(3000)) { record.webPid = start("web", ["scripts/start.mjs"]); await waitPort(3000); }
// Only start a missing recorded worker; never terminate a process from this launcher.
let workerAlive = false;
if (record.workerPid) { try { process.kill(record.workerPid, 0); workerAlive = true; } catch { /* Previous worker exited. */ } }
if (!workerAlive) record.workerPid = start("worker", ["--import", "tsx", "worker/index.ts"]);
record.projectRoot = root;
writeFileSync(recordPath, JSON.stringify(record, null, 2));
console.log("Local workbench ready: http://127.0.0.1:3000/feed");
