import "dotenv/config";
import { Client } from "pg";
import { readWorkerHealth } from "../src/server/worker-heartbeat";

async function checkWeb() {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  try {
    const host = process.env.OPC_HOST === "::1" ? "[::1]" : "127.0.0.1";
    const response = await fetch(`http://${host}:${port}/login`, { redirect: "manual", signal: AbortSignal.timeout(3000) });
    await response.body?.cancel();
    return response.ok && response.headers.get("x-frame-options") === "DENY";
  } catch { return false; }
}

async function checkDatabase() {
  if (!process.env.DATABASE_URL) return null;
  let client: Client | undefined;
  try {
    client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000, statement_timeout: 2500, query_timeout: 3000 });
    await client.connect();
    const { rows } = await client.query<{ queued: number; overdue: number; recentFailures: number }>(`
      SELECT count(*) FILTER (WHERE status = 'queued')::int AS queued,
             count(*) FILTER (WHERE status = 'queued' AND type IN ('source.sync', 'content.extract')
               AND "nextAttemptAt" < (now() AT TIME ZONE 'UTC') - interval '10 minutes')::int AS overdue,
             count(*) FILTER (WHERE status = 'failed')::int AS "recentFailures"
      FROM "JobRun" WHERE status = 'queued'
        OR (status = 'failed' AND "finishedAt" > (now() AT TIME ZONE 'UTC') - interval '1 hour')
    `);
    return rows[0] ?? null;
  } catch { return null; }
  finally { await client?.end().catch(() => {}); }
}

const [web, queue, worker] = await Promise.all([checkWeb(), checkDatabase(), readWorkerHealth()]);
const ok = web && queue?.overdue === 0 && worker.ok;
console.log(JSON.stringify({ ok, web, database: queue !== null, worker, queue }));
process.exitCode = ok ? 0 : 1;
