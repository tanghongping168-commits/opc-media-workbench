import { createHash, randomBytes } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
if (process.platform !== "win32" || process.arch !== "x64")
  throw Error(
    "Install matching PostgreSQL client tools with your system package manager and set OPC_PG_BIN to their bin directory.",
  );
const config = resolve(".local/postgres-tools.json");
if (existsSync(config)) {
  const saved = JSON.parse(readFileSync(config, "utf8"));
  if (
    typeof saved.binDir === "string" &&
    existsSync(join(saved.binDir, "pg_dump.exe")) &&
    existsSync(join(saved.binDir, "pg_restore.exe"))
  ) {
    console.log("Existing local PostgreSQL tools preserved: " + saved.binDir);
    process.exit(0);
  }
}
const project = createHash("sha256")
    .update(resolve("."))
    .digest("hex")
    .slice(0, 12),
  base = resolve(
    join(parse(resolve(".")).root, "opc-runtime", project, "pg-tools"),
  );
if (!/^[\x20-\x7e]+$/.test(base))
  throw Error("PostgreSQL tools require an ASCII runtime path on Windows.");
mkdirSync(base, { recursive: true });
const source = "https://sbp.enterprisedb.com/getfile.jsp?fileid=1260609",
  expectedUrl =
    "https://get.enterprisedb.com/postgresql/postgresql-18.6-5-windows-x64-binaries.zip";
const expectedSha256 =
  "e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2";
const resume = process.argv
  .find((arg) => arg.startsWith("--resume="))
  ?.slice(9);
const directory = resume
    ? resolve(resume).slice(0, -9)
    : join(base, "18.6-" + randomBytes(6).toString("hex")),
  archive = directory + ".zip",
  partial = archive + ".part";
if (
  resume &&
  (dirname(resolve(resume)) !== base ||
    !/^18\.6-[a-f0-9]{12}\.zip\.part$/.test(
      resolve(resume).slice(base.length + 1),
    ))
)
  throw Error(
    "Resume only an installer-owned partial archive in the configured tools cache.",
  );
const offset = resume ? statSync(partial).size : 0;
const response = await fetch(source, {
  signal: AbortSignal.timeout(1800000),
  ...(offset ? { headers: { Range: "bytes=" + offset + "-" } } : {}),
});
if (
  response.status !== (offset ? 206 : 200) ||
  response.url !== expectedUrl ||
  !response.body ||
  offset + Number(response.headers.get("content-length")) !== 384620317
)
  throw Error("Unexpected PostgreSQL client archive response.");
let bytes = offset,
  last = Date.now();
const monitor = new TransformStream<Uint8Array, Uint8Array>({
  transform(chunk, controller) {
    bytes += chunk.length;
    if (bytes > 512_000_000) throw Error("Client archive exceeded size limit");
    if (Date.now() - last > 10000) {
      console.log(
        "Downloading PostgreSQL client archive: " +
          Math.round(bytes / 1048576) +
          " MiB",
      );
      last = Date.now();
    }
    controller.enqueue(chunk);
  },
});
console.log(
  "Downloading official PostgreSQL 18.6 client archive; no server installation or restart.",
);
await pipeline(
  Readable.fromWeb(response.body.pipeThrough(monitor) as never),
  createWriteStream(partial, { flags: offset ? "a" : "wx", mode: 0o600 }),
);
renameSync(partial, archive);
const hash = createHash("sha256");
for await (const b of createReadStream(archive)) hash.update(b);
const sha256 = hash.digest("hex");
if (expectedSha256 && sha256 !== expectedSha256)
  throw Error("Official archive differs from the pinned tested build.");
mkdirSync(directory);
const extracted = await run(
  "powershell.exe",
  [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    fileURLToPath(new URL("./extract-postgres-tools.ps1", import.meta.url)),
    "-Archive",
    archive,
    "-Destination",
    directory,
  ],
  { windowsHide: true, timeout: 180000, maxBuffer: 1000000 },
);
console.log(extracted.stdout.trim());
const binDir = join(directory, "bin"),
  versions: Record<string, string> = {},
  binaries: Record<string, string> = {};
for (const name of ["pg_dump", "pg_restore"]) {
  const executable = join(binDir, name + ".exe");
  const result = await run(executable, ["--version"], {
    windowsHide: true,
    timeout: 30000,
  });
  versions[name] = result.stdout.trim();
  if (!/^pg_(dump|restore) \(PostgreSQL\) 18\.6\b/.test(versions[name]))
    throw Error("Unexpected native tool version");
  binaries[name] = createHash("sha256")
    .update(readFileSync(executable))
    .digest("hex");
}
mkdirSync(dirname(config), { recursive: true });
writeFileSync(
  config,
  JSON.stringify(
    {
      binDir,
      source,
      finalUrl: response.url,
      archiveBytes: bytes,
      archiveSha256: sha256,
      binaries,
      versions,
      installedAt: new Date().toISOString(),
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
if (!process.argv.includes("--keep-archive")) unlinkSync(archive);
console.log(JSON.stringify({ binDir, archiveSha256: sha256, versions }));
