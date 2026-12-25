import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  createReadStream,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Client } from "pg";
import { z } from "zod";
import { checkTools, PgToolError, runPg } from "./postgres-tools";

const run = promisify(execFile),
  hex = z.string().regex(/^[a-f0-9]{64}$/),
  identifier = z
    .string()
    .min(1)
    .max(128)
    .refine((v) => !v.includes("\0"));
export const backupManifest = z
  .object({
    format: z.literal("opc-postgresql-bundle-v2"),
    generatedAt: z.string().datetime(),
    snapshotAt: z.string().datetime(),
    database: identifier,
    serverVersion: z.string(),
    serverMajor: z.number().int().positive(),
    tools: z.object({ pg_dump: z.string(), pg_restore: z.string() }),
    application: z.object({
      version: z.string(),
      schemaSha256: hex,
      packageLockSha256: hex,
    }),
    archive: z.object({
      file: z.literal("database.dump"),
      bytes: z.number().int().positive(),
      sha256: hex,
    }),
    tables: z
      .array(
        z.object({
          schema: identifier,
          name: identifier,
          rows: z.number().int().nonnegative(),
          sha256: hex,
        }),
      )
      .min(1)
      .max(10000),
    migrations: z.array(z.object({ name: identifier, checksum: hex })).min(1),
    externalFiles: z.object({
      mode: z.literal("not-configured"),
      count: z.literal(0),
    }),
    sensitivity: z.literal(
      "private-operational-backup-with-auth-and-encrypted-provider-data",
    ),
  })
  .strict();
export type BackupManifest = z.infer<typeof backupManifest>;
export const quoted = (value: string) => '"' + value.replace(/"/g, '""') + '"';
export function databaseName(url: URL) {
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!name || name.includes("\0"))
    throw new PgToolError(
      "DATABASE_CONFIG_INVALID",
      "A database name is required.",
    );
  return name;
}
export async function privateDirectory(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(path, { mode: 0o700 });
  if (process.platform === "win32") {
    const identity = await run("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      windowsHide: true,
      timeout: 10000,
    });
    const sid = identity.stdout.match(/S-\d-\d+(?:-\d+)+/)?.[0];
    if (!sid)
      throw new PgToolError(
        "BACKUP_PERMISSIONS",
        "Cannot identify the local Windows account for private backup permissions.",
      );
    await run(
      "icacls.exe",
      [
        path,
        "/inheritance:r",
        "/grant:r",
        "*" + sid + ":(OI)(CI)F",
        "*S-1-5-18:(OI)(CI)F",
      ],
      { windowsHide: true, timeout: 10000 },
    );
  }
}
function writeAtomicJson(path: string, value: unknown) {
  const temporary = path + ".part",
    fd = openSync(temporary, "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value, null, 2));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (existsSync(path))
    throw new PgToolError(
      "ARTIFACT_EXISTS",
      "Refusing to replace an existing recovery artifact.",
    );
  renameSync(temporary, path);
}
export async function fileHash(path: string) {
  const h = createHash("sha256");
  for await (const bytes of createReadStream(path)) h.update(bytes);
  return h.digest("hex");
}
function sourceHash(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
export function migrationMatches(sql: Buffer, checksum: string) {
  const text = sql.toString("utf8"),
    variants = [
      sql,
      Buffer.from(text.replace(/\r\n/g, "\n")),
      Buffer.from(text.replace(/\r?\n/g, "\r\n")),
    ];
  return variants.some(
    (bytes) => createHash("sha256").update(bytes).digest("hex") === checksum,
  );
}
function checkMigrations(
  migrations: BackupManifest["migrations"],
  root: string,
) {
  for (const migration of migrations) {
    if (!/^[a-zA-Z0-9_-]+$/.test(migration.name))
      throw new PgToolError(
        "MIGRATION_INVALID",
        "Backup migration identifier is invalid.",
      );
    const path = join(
      root,
      "prisma/migrations",
      migration.name,
      "migration.sql",
    );
    if (
      !existsSync(path) ||
      !migrationMatches(readFileSync(path), migration.checksum)
    )
      throw new PgToolError(
        "MIGRATION_MISMATCH",
        "Use the matching application migration files before restoring " +
          migration.name +
          ".",
      );
  }
}
async function tableInventory(client: Client) {
  return (
    await client.query<{ schema: string; name: string }>(
      `SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%' ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"`,
    )
  ).rows;
}
export async function digestTables(client: Client) {
  const result: BackupManifest["tables"] = [];
  for (const table of await tableInventory(client)) {
    const keys = (
      await client.query<{ name: string }>(
        `SELECT a.attname AS name FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(attnum,position) JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.attnum WHERE i.indisprimary AND n.nspname=$1 AND c.relname=$2 AND k.position<=i.indnkeyatts ORDER BY k.position`,
        [table.schema, table.name],
      )
    ).rows;
    const ordering = keys.length
      ? "jsonb_build_array(" +
        keys.map((k) => "t." + quoted(k.name)).join(",") +
        ')::text COLLATE "C"'
      : 'to_jsonb(t)::text COLLATE "C"';
    await client.query(
      "DECLARE opc_backup_rows NO SCROLL CURSOR FOR SELECT to_jsonb(t)::text AS payload FROM " +
        quoted(table.schema) +
        "." +
        quoted(table.name) +
        " t ORDER BY " +
        ordering,
    );
    const hash = createHash("sha256");
    let rows = 0;
    try {
      while (true) {
        const chunk = await client.query<{ payload: string }>(
          "FETCH FORWARD 100 FROM opc_backup_rows",
        );
        if (!chunk.rows.length) break;
        for (const row of chunk.rows) {
          const bytes = Buffer.from(row.payload, "utf8");
          hash.update(String(bytes.length) + ":");
          hash.update(bytes);
          hash.update("\n");
          rows++;
          if (!Number.isSafeInteger(rows))
            throw new PgToolError(
              "BACKUP_TOO_LARGE",
              "Table row count exceeds the manifest format.",
            );
        }
      }
    } finally {
      await client.query("CLOSE opc_backup_rows");
    }
    result.push({ ...table, rows, sha256: hash.digest("hex") });
  }
  return result;
}
async function startSnapshot(client: Client) {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  await client.query("SET LOCAL DateStyle='ISO, YMD'");
  await client.query("SET LOCAL IntervalStyle='iso_8601'");
  await client.query("SET LOCAL bytea_output='hex'");
}
export async function createBackup(
  url: URL,
  destination?: string,
  root = resolve("."),
) {
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  let directory: string | undefined, descriptor: number | undefined;
  try {
    const serverVersion = String(
        (await client.query("SHOW server_version")).rows[0].server_version,
      ),
      serverMajor = Number(serverVersion.split(".")[0]),
      tools = await checkTools(url, serverMajor);
    if (process.env.OPC_STORAGE_DIR || existsSync(join(root, ".local/uploads")))
      throw new PgToolError(
        "FILES_NOT_SUPPORTED",
        "A user file store is present; database-only backup cannot claim a complete file snapshot.",
      );
    const target = resolve(
      destination ??
        join(
          root,
          ".local/backups",
          "opc-" +
            new Date().toISOString().replace(/[:.]/g, "-") +
            "-" +
            randomBytes(4).toString("hex"),
        ),
    );
    await privateDirectory(target);
    directory = target;
    await startSnapshot(client);
    const info = (
      await client.query(
        "SELECT pg_export_snapshot() AS id,transaction_timestamp() AS at",
      )
    ).rows[0];
    const migrations = (
      await client.query<{ name: string; checksum: string }>(
        `SELECT migration_name AS name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
      )
    ).rows;
    checkMigrations(migrations, root);
    const tables = await digestTables(client),
      partial = join(directory, "database.dump.part");
    descriptor = openSync(partial, "wx", 0o600);
    await runPg(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-acl", "--snapshot=" + info.id],
      url,
      {
        output: descriptor,
        diagnosticFile: join(directory, "pg_dump.diagnostic.log"),
      },
    );
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    await client.query("COMMIT");
    const archive = join(directory, "database.dump");
    renameSync(partial, archive);
    const manifest = backupManifest.parse({
      format: "opc-postgresql-bundle-v2",
      generatedAt: new Date().toISOString(),
      snapshotAt: new Date(info.at).toISOString(),
      database: databaseName(url),
      serverVersion,
      serverMajor,
      tools,
      application: {
        version: JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
          .version,
        schemaSha256: sourceHash(join(root, "prisma/schema.prisma")),
        packageLockSha256: sourceHash(join(root, "package-lock.json")),
      },
      archive: {
        file: "database.dump",
        bytes: statSync(archive).size,
        sha256: await fileHash(archive),
      },
      tables,
      migrations,
      externalFiles: { mode: "not-configured", count: 0 },
      sensitivity:
        "private-operational-backup-with-auth-and-encrypted-provider-data",
    });
    writeAtomicJson(join(directory, "manifest.json"), manifest);
    return { directory, manifest };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    if (directory)
      writeFileSync(
        join(directory, "failure.json"),
        JSON.stringify({
          ready: false,
          code: error instanceof PgToolError ? error.code : "BACKUP_FAILED",
          at: new Date().toISOString(),
        }),
        { mode: 0o600 },
      );
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    await client.end();
  }
}
export async function verifyBundle(directory: string, root = resolve(".")) {
  const bundle = resolve(directory),
    manifestPath = join(bundle, "manifest.json");
  if (!existsSync(manifestPath) || statSync(manifestPath).size > 4_000_000)
    throw new PgToolError(
      "MANIFEST_MISSING",
      "Supply a completed v2 backup bundle directory containing manifest.json.",
    );
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    throw new PgToolError(
      "MANIFEST_INVALID",
      "Backup manifest is not valid JSON.",
    );
  }
  const parsed = backupManifest.safeParse(value);
  if (!parsed.success)
    throw new PgToolError(
      "MANIFEST_INVALID",
      "Backup manifest is incomplete or uses an unsupported format.",
    );
  const manifest = parsed.data,
    archive = join(bundle, manifest.archive.file);
  if (
    !existsSync(archive) ||
    statSync(archive).size !== manifest.archive.bytes ||
    (await fileHash(archive)) !== manifest.archive.sha256
  )
    throw new PgToolError(
      "BACKUP_INTEGRITY",
      "Backup archive size/hash does not match its manifest.",
    );
  const seen = new Set<string>();
  for (const t of manifest.tables) {
    const key = t.schema + "\0" + t.name;
    if (seen.has(key))
      throw new PgToolError(
        "MANIFEST_INVALID",
        "Backup manifest contains duplicate tables.",
      );
    seen.add(key);
  }
  if (!seen.has("public\0_prisma_migrations"))
    throw new PgToolError(
      "MANIFEST_INVALID",
      "Backup does not include application migration evidence.",
    );
  checkMigrations(manifest.migrations, root);
  return { manifest, archive, bundle };
}
export async function pauseRestored(client: Client, snapshotAt: string) {
  const tables = new Set(
      (await tableInventory(client))
        .filter((t) => t.schema === "public")
        .map((t) => t.name),
    ),
    changes: Record<string, number> = {};
  await client.query("BEGIN");
  try {
    // Prisma's timestamp-without-time-zone columns hold UTC wall-clock values.
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    if (tables.has("Source"))
      changes.sourcesPaused =
        (
          await client.query(
            `UPDATE "Source" SET status='paused',"updatedAt"=now() WHERE status='active'`,
          )
        ).rowCount ?? 0;
    if (tables.has("CollectionRule"))
      changes.rulesPaused =
        (
          await client.query(
            `UPDATE "CollectionRule" SET active=false,"updatedAt"=now() WHERE active=true`,
          )
        ).rowCount ?? 0;
    if (tables.has("ProviderConfig"))
      changes.providersDisabled =
        (
          await client.query(
            `UPDATE "ProviderConfig" SET active=false,"configRevision"="configRevision"+1,"updatedAt"=now() WHERE active=true`,
          )
        ).rowCount ?? 0;
    if (tables.has("BriefingProfile"))
      changes.briefingsPaused =
        (
          await client.query(
            `UPDATE "BriefingProfile" SET scheduled=false,config=jsonb_set(config,'{scheduled}','false'::jsonb),revision=revision+1,"updatedAt"=now() WHERE scheduled=true OR config->>'scheduled'='true'`,
          )
        ).rowCount ?? 0;
    if (tables.has("ResurfacePreference"))
      changes.recommendationsDisabled =
        (
          await client.query(
            `INSERT INTO "ResurfacePreference" ("ownerId",enabled,"maxItems","minAgeDays","cooldownDays",revision) SELECT id,false,3,7,7,1 FROM "user" ON CONFLICT ("ownerId") DO UPDATE SET enabled=false,revision="ResurfacePreference".revision+1 WHERE "ResurfacePreference".enabled=true`,
          )
        ).rowCount ?? 0;
    if (tables.has("FocusSession")) {
      const sessions = (
        await client.query<{
          id: string;
          events: { at: string; type: string }[];
        }>(
          `SELECT id,events FROM "FocusSession" WHERE status='active' FOR UPDATE`,
        )
      ).rows;
      for (const session of sessions) {
        const latest = Math.max(
          Date.parse(snapshotAt),
          ...session.events.map((e) => Date.parse(e.at)),
        );
        if (!Number.isFinite(latest))
          throw new PgToolError(
            "FOCUS_STATE_INVALID",
            "A restored focus session has invalid event timestamps.",
          );
        await client.query(
          `UPDATE "FocusSession" SET status='paused',events=events||$2::jsonb,revision=revision+1 WHERE id=$1`,
          [
            session.id,
            JSON.stringify([
              { type: "pause", at: new Date(latest).toISOString() },
            ]),
          ],
        );
      }
      changes.focusPaused = sessions.length;
    }
    if (tables.has("JobRun")) {
      const affected = (
        await client.query<{ id: string }>(
          `UPDATE "JobRun" SET status='cancelled',phase='restored_paused',"cancelRequestedAt"=now(),"finishedAt"=now(),"leaseExpiresAt"=NULL,"fencingToken"="fencingToken"+1,"updatedAt"=now() WHERE status IN ('queued','running') RETURNING id`,
        )
      ).rows;
      changes.jobsCancelled = affected.length;
      for (const job of affected) {
        if (tables.has("JobAttempt"))
          await client.query(
            `UPDATE "JobAttempt" SET "finishedAt"=now(),error='RESTORED_PAUSED' WHERE "jobRunId"=$1 AND "finishedAt" IS NULL`,
            [job.id],
          );
        if (tables.has("JobEvent"))
          await client.query(
            `INSERT INTO "JobEvent" (id,"jobRunId",phase,message) VALUES ($1,$2,'restored_paused','恢复后已暂停；未完成作业不会自动重跑')`,
            [randomBytes(16).toString("hex"), job.id],
          );
      }
    }
    if (tables.has("session"))
      changes.sessionsInvalidated =
        (await client.query('DELETE FROM "session"')).rowCount ?? 0;
    if (tables.has("ReviewSession"))
      changes.reviewSessionsExpired =
        (
          await client.query(
            'UPDATE "ReviewSession" SET "expiresAt"=LEAST("expiresAt",now()) WHERE "consumedAt" IS NULL AND "expiresAt">now()',
          )
        ).rowCount ?? 0;
    await client.query("COMMIT");
    return changes;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
export async function restoreBackup(
  adminUrl: URL,
  directory: string,
  root = resolve("."),
) {
  const source = await verifyBundle(directory, root),
    url = new URL(adminUrl);
  url.pathname = "/postgres";
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  let created: string | undefined,
    reportDirectory: string | undefined,
    ready = false;
  try {
    const serverVersion = String(
        (await admin.query("SHOW server_version")).rows[0].server_version,
      ),
      major = Number(serverVersion.split(".")[0]);
    if (major !== source.manifest.serverMajor)
      throw new PgToolError(
        "SERVER_VERSION_MISMATCH",
        "This recovery workflow requires the same PostgreSQL major as the backup.",
      );
    const tools = await checkTools(url, major),
      name = "opc_restore_" + Date.now() + "_" + randomBytes(4).toString("hex");
    reportDirectory = join(root, ".local/restores", name);
    await privateDirectory(reportDirectory);
    let fd = openSync(source.archive, "r");
    try {
      await runPg("pg_restore", ["--list"], url, {
        input: fd,
        diagnosticFile: join(reportDirectory, "archive-check.diagnostic.log"),
      });
    } finally {
      closeSync(fd);
    }
    await admin.query(
      "CREATE DATABASE " + quoted(name) + " TEMPLATE template0",
    );
    created = name;
    const target = new URL(adminUrl);
    target.pathname = "/" + name;
    fd = openSync(source.archive, "r");
    try {
      await runPg(
        "pg_restore",
        [
          "--format=custom",
          "--no-owner",
          "--no-acl",
          "--exit-on-error",
          "--single-transaction",
          "--dbname=" + name,
        ],
        target,
        {
          input: fd,
          diagnosticFile: join(reportDirectory, "pg_restore.diagnostic.log"),
        },
      );
    } finally {
      closeSync(fd);
    }
    const verify = new Client({ connectionString: target.toString() }),
      adjust = new Client({ connectionString: target.toString() });
    await verify.connect();
    await adjust.connect();
    let changes: Record<string, number>, digests: BackupManifest["tables"];
    try {
      await startSnapshot(verify);
      await verify.query("SELECT pg_export_snapshot()");
      changes = await pauseRestored(adjust, source.manifest.snapshotAt);
      digests = await digestTables(verify);
      if (JSON.stringify(digests) !== JSON.stringify(source.manifest.tables))
        throw new PgToolError(
          "RESTORE_DATA_MISMATCH",
          "Restored table inventory, row counts or content hashes do not match the backup snapshot.",
        );
      await verify.query("COMMIT");
    } finally {
      await verify.end();
      await adjust.end();
    }
    if ((await fileHash(source.archive)) !== source.manifest.archive.sha256)
      throw new PgToolError(
        "BACKUP_CHANGED",
        "Backup archive changed during restoration.",
      );
    const applied = new Set(source.manifest.migrations.map((m) => m.name)),
      pendingMigrations = readdirSync(join(root, "prisma/migrations"), {
        withFileTypes: true,
      })
        .filter((e) => e.isDirectory() && !applied.has(e.name))
        .map((e) => e.name)
        .sort();
    const report = {
      format: "opc-restore-report-v1",
      ready: true,
      database: name,
      verifiedAt: new Date().toISOString(),
      sourceManifestSha256: await fileHash(
        join(source.bundle, "manifest.json"),
      ),
      tablesVerified: digests.length,
      rowsVerified: digests.reduce((n, t) => n + t.rows, 0),
      allContentHashesMatched: true,
      serverVersion,
      tools,
      changes,
      pendingMigrations,
      externalFiles: source.manifest.externalFiles,
      keyRestoration:
        "OPC_ENCRYPTION_KEY remains separate; provider connectivity is not verified by this restore.",
    };
    writeAtomicJson(join(reportDirectory, "restore-report.json"), report);
    ready = true;
    return { databaseUrl: target, database: name, reportDirectory, report };
  } catch (error) {
    if (created)
      await admin.query(
        "ALTER DATABASE " + quoted(created) + " ALLOW_CONNECTIONS false",
      );
    if (reportDirectory)
      writeFileSync(
        join(reportDirectory, "failure.json"),
        JSON.stringify({
          ready: false,
          database: created ?? null,
          connectionsDisabled: !!created,
          code: error instanceof PgToolError ? error.code : "RESTORE_FAILED",
          at: new Date().toISOString(),
        }),
        { mode: 0o600 },
      );
    throw error;
  } finally {
    if (!ready && created)
      console.error(
        "Restore target retained with connections disabled: " + created,
      );
    await admin.end();
  }
}
