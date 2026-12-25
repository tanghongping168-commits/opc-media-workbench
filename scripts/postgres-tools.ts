import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
export class PgToolError extends Error {
  constructor(
    public code: string,
    message: string,
    public diagnosticFile?: string,
  ) {
    super(message);
  }
}
export function pgBinary(name: "pg_dump" | "pg_restore") {
  const suffix = process.platform === "win32" ? ".exe" : "";
  if (process.env.OPC_PG_BIN)
    return join(process.env.OPC_PG_BIN, name + suffix);
  if (existsSync(resolve(".local/postgres-tools.json"))) {
    const config = JSON.parse(
      readFileSync(resolve(".local/postgres-tools.json"), "utf8"),
    );
    if (typeof config.binDir !== "string")
      throw new PgToolError(
        "TOOLS_CONFIG_INVALID",
        "Local PostgreSQL tools configuration is invalid.",
      );
    const file = join(config.binDir, name + suffix);
    if (existsSync(file)) return file;
  }
  if (
    process.platform === "win32" &&
    existsSync(resolve(".local/postgres-location.json"))
  ) {
    const location = JSON.parse(
      readFileSync(resolve(".local/postgres-location.json"), "utf8"),
    );
    const file = join(
      dirname(location.databaseDir),
      "native-link/bin",
      name + suffix,
    );
    if (existsSync(file)) return file;
  }
  return name;
}
export function pgEnv(url: URL) {
  return {
    ...process.env,
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGCONNECT_TIMEOUT: "15",
    ...(url.searchParams.get("sslmode")
      ? { PGSSLMODE: url.searchParams.get("sslmode")! }
      : {}),
  };
}
export function toolMajor(output: string) {
  const value = output.match(
    /^pg_(?:dump|restore) \(PostgreSQL\) (\d+)(?:\.\d+)?/m,
  );
  if (!value)
    throw new PgToolError(
      "TOOLS_VERSION_INVALID",
      "Cannot identify the PostgreSQL client utility version.",
    );
  return Number(value[1]);
}
export async function runPg(
  name: "pg_dump" | "pg_restore",
  args: string[],
  url: URL,
  options: {
    input?: number;
    output?: number;
    capture?: boolean;
    diagnosticFile?: string;
    timeoutMs?: number;
  } = {},
) {
  return await new Promise<string>((resolvePromise, reject) => {
    const child = spawn(pgBinary(name), [...args, "--no-password"], {
      env: pgEnv(url),
      windowsHide: true,
      stdio: [
        options.input ?? "ignore",
        options.capture ? "pipe" : (options.output ?? "ignore"),
        "pipe",
      ],
    });
    let stdout = "",
      stderr = "",
      settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (stderr && options.diagnosticFile)
          writeFileSync(options.diagnosticFile, stderr, {
            flag: "wx",
            mode: 0o600,
          });
      } catch {
        reject(
          new PgToolError(
            "DIAGNOSTIC_WRITE_FAILED",
            "Could not save private PostgreSQL diagnostics.",
          ),
        );
        return;
      }
      if (error) reject(error);
      else resolvePromise(stdout.trim());
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(
        new PgToolError(
          "TOOLS_TIMEOUT",
          name + " exceeded its time limit; no success was published.",
          options.diagnosticFile,
        ),
      );
    }, options.timeoutMs ?? 900000);
    child.stdout?.on("data", (bytes) => {
      if (stdout.length < 64000) stdout += bytes.toString();
    });
    child.stderr?.on("data", (bytes) => {
      if (stderr.length < 1000000) stderr += bytes.toString();
    });
    child.once("error", () =>
      finish(
        new PgToolError(
          "TOOLS_MISSING",
          "PostgreSQL client utility could not start. Run npm run db:tools:setup or configure OPC_PG_BIN.",
        ),
      ),
    );
    child.once("close", (code) =>
      finish(
        code === 0
          ? undefined
          : new PgToolError(
              "TOOLS_FAILED",
              name +
                " failed (exit " +
                code +
                "). Private diagnostics: " +
                (options.diagnosticFile ?? "not recorded"),
              options.diagnosticFile,
            ),
      ),
    );
  });
}
export async function checkTools(url: URL, serverMajor: number) {
  const dump = await runPg("pg_dump", ["--version"], url, {
      capture: true,
      timeoutMs: 30000,
    }),
    restore = await runPg("pg_restore", ["--version"], url, {
      capture: true,
      timeoutMs: 30000,
    });
  if (toolMajor(dump) !== serverMajor || toolMajor(restore) !== serverMajor)
    throw new PgToolError(
      "TOOLS_VERSION_MISMATCH",
      "Use pg_dump and pg_restore from PostgreSQL major " +
        serverMajor +
        " for this recovery workflow.",
    );
  return { pg_dump: dump, pg_restore: restore };
}
