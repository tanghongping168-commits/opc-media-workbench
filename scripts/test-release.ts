import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { pauseRestored } from "./backup-core";
import { activeBuildDirectory, bundledPrivateEntries, resolveStandalone, verifyPreparedBuild } from "./release-build.mjs";
import { startReleaseTestProxy } from "./release-test-proxy";

const interactive = process.argv.includes("--browser");
const useHttpsProxy = process.argv.includes("--https-proxy");
if (interactive && useHttpsProxy) throw new Error("The HTTPS fixture uses ephemeral trust and is intended for the automated client.");

const buildDirectory: string = activeBuildDirectory();
verifyPreparedBuild(buildDirectory);
assert.deepEqual(bundledPrivateEntries(resolveStandalone(buildDirectory)), [], "Standalone output must not contain private project files");

// Exercise the built server and worker in a fresh database; never reuse owner fixtures.
const url = new URL(process.env.DATABASE_URL!);
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw Error("Release smoke test requires local PostgreSQL.");
const name = "opc_release_test_" + Date.now() + "_" + randomBytes(4).toString("hex");
url.pathname = "/postgres";
const admin = new Client({ connectionString: url.toString() });
await admin.connect();
await admin.query('CREATE DATABASE "' + name + '"');
await admin.query(`ALTER DATABASE "${name}" SET timezone TO 'Asia/Shanghai'`);
url.pathname = "/" + name;
const socket = createServer();
await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
const port = (socket.address() as { port: number }).port;
await new Promise<void>(resolve => socket.close(() => resolve()));
const temporaryRoot = resolve(tmpdir());
const releaseState = mkdtempSync(join(temporaryRoot, "opc-release-test-"));
const children: ChildProcess[] = [];
let proxy: Awaited<ReturnType<typeof startReleaseTestProxy>> | undefined;
let db: typeof import("../src/server/db").db | undefined;
let successful = false;
let serverLog = "";
try {
  if (useHttpsProxy) proxy = await startReleaseTestProxy(port, releaseState);
  const origin = proxy?.origin ?? ("http://127.0.0.1:" + port);
  const send = proxy?.request ?? fetch;
  Object.assign(process.env, { DATABASE_URL: url.toString(), BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"), OPC_STATE_DIR: releaseState, OPC_TRUSTED_PROXY: proxy ? "1" : "0" });
  const migrated = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: process.env, windowsHide: true, stdio: "pipe" });
  assert.equal(migrated.status, 0, "Isolated migrations failed");
  db = (await import("../src/server/db")).db;
  const { createAuth } = await import("../src/server/auth");
  const email = "release-smoke@example.test", password = interactive ? "Release-browser-test-only-password-123" : randomBytes(24).toString("base64url");
  const created = await createAuth(true).api.signUpEmail({ body: { email, password, name: "Release smoke owner", username: "release_smoke" } });
  const item = await db.contentItem.create({ data: { ownerId: created.user.id, canonicalUrl: "https://example.test/smoke", originalUrl: "https://example.test/smoke", title: "隔离发布验证文章", platform: "example.test", tags: [], publishedAt: new Date(), state: { create: { ownerId: created.user.id, saved: true } } } });
  const text = "这是一篇隔离测试文章，用于验证生产构建中的登录、列表、正文阅读和文章状态保存。";
  await db.contentVersion.create({ data: { ownerId: created.user.id, itemId: item.id, text, textHash: createHash("sha256").update(text).digest("hex"), blocks: [{ id: "p1", text }], provenance: { method: "release-smoke-fixture" } } });
  await db.contentItem.update({ where: { id: item.id }, data: { textStatus: "available" } });
  const server = spawn(process.execPath, ["scripts/start.mjs"], { env: { ...process.env, PORT: String(port), OPC_HOST: "127.0.0.1" }, windowsHide: true, stdio: "pipe" });
  children.push(server);
  server.stdout?.on("data", chunk => { serverLog = (serverLog + chunk).slice(-4000); });
  server.stderr?.on("data", chunk => { serverLog = (serverLog + chunk).slice(-4000); });
  server.on("error", () => {});
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) break;
    try {
      const response = await send(origin + "/login", { signal: AbortSignal.timeout(1000) });
      ready = response.ok;
      await response.body?.cancel();
    } catch { /* Still starting. */ }
    if (ready) break;
    await delay(500);
  }
  assert.ok(ready, "Built production server did not become ready");
  const anonymous = await send(origin + "/feed", { redirect: "manual" });
  assert.equal(anonymous.status, 307);
  assert.equal(anonymous.headers.get("location"), "/login");
  const login = await send(origin + "/login");
  assert.equal(login.headers.get("x-content-type-options"), "nosniff");
  assert.equal(login.headers.get("x-frame-options"), "DENY");
  assert.ok(login.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
  const loginHtml = await login.text();
  assert.ok(loginHtml.includes("回到你的阅读空间"));
  assert.match(loginHtml, /<form[^>]*\bmethod="post"/i, "The fallback form must never put credentials in a URL");
  const staticImage = await send(origin + "/cruip/workflow-01.png");
  assert.equal(staticImage.status, 200);
  await staticImage.body?.cancel();
  assert.equal((await send(origin + "/_next/image?url=%2Fcruip%2Fworkflow-01.png&w=640&q=75")).status, 404);
  const request = (path: string, init: RequestInit = {}) => send(origin + "/api/" + path, { ...init, signal: AbortSignal.timeout(15_000) });
  assert.equal((await request("articles")).status, 401);
  const signIn = () => request("auth/sign-in/username", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...(proxy ? { "X-OPC-Client-IP": "192.0.2.20" } : {}) }, body: JSON.stringify({ username: "release_smoke", password }) });
  const signed = await signIn();
  if (signed.status !== 200) {
    const failure = await signed.json().catch(() => ({}));
    console.error("Sign-in diagnostic code:", failure.error?.code || failure.code || "unknown");
  }
  assert.equal(signed.status, 200, "Username sign-in failed on the built server");
  assert.equal(signed.headers.get("cache-control"), "private, no-store");
  const cookies = signed.headers.getSetCookie();
  const sessionCookie = cookies.find(value => /httponly/i.test(value) && /samesite=lax/i.test(value));
  assert.ok(sessionCookie, "Missing session cookie with HttpOnly and SameSite=Lax");
  assert.equal(/;\s*secure(?:;|$)/i.test(sessionCookie), useHttpsProxy, "Cookie transport must match the public origin");
  if (proxy) {
    const session = await db.session.findFirstOrThrow({ where: { userId: created.user.id }, orderBy: { createdAt: "desc" } });
    assert.equal(session.ipAddress, "127.0.0.1", "The app must use the address set by the proxy");
  }
  const cookie = cookies.map(value => value.split(";")[0]).join("; ");
  const headers = { Cookie: cookie, Origin: origin, "Content-Type": "application/json" };
  const feed = await request("articles", { headers });
  assert.equal(feed.status, 200);
  assert.equal(feed.headers.get("cache-control"), "private, no-store");
  assert.ok((await feed.json()).items.some((row: { id: string }) => row.id === item.id));
  assert.equal((await send(origin + "/feed", { headers: { Cookie: cookie } })).status, 200);
  const update = await request("items/" + item.id + "/state", { method: "PATCH", headers, body: JSON.stringify({ later: true }) });
  assert.equal(update.status, 200);
  assert.equal((await db.itemState.findUniqueOrThrow({ where: { itemId: item.id } })).later, true);
  assert.equal((await request("preferences", { method: "PATCH", headers: { ...headers, Origin: "https://foreign.example" }, body: "{}" })).status, 403);
  assert.equal((await request("preferences", { method: "PATCH", headers, body: "{" })).status, 400);
  assert.equal((await request("preferences", { method: "PATCH", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: "{}" })).status, 403);
  writeFileSync(join(releaseState, "weibo-session.json"), JSON.stringify({ ownerId: created.user.id, cookies: { SUB: "release-test-fixture" } }), { mode: 0o600 });
  const connection = await request("weibo/connection", { headers });
  assert.equal(connection.status, 200);
  assert.deepEqual(await connection.json(), { connected: true });
  assert.equal((await request("auth/sign-out", { method: "POST", headers })).status, 200);
  assert.equal((await request("articles", { headers })).status, 401);
  if (proxy) {
    // Exercise the configured limit using only the disposable login identity.
    for (let attempt = 1; attempt < 5; attempt++) {
      const response = await signIn();
      assert.equal(response.status, 200);
      await response.body?.cancel();
    }
    assert.equal((await signIn()).status, 429);
    console.log("HTTPS proxy smoke passed: Secure session cookie, trusted client IP, origin enforcement and login rate limit.");
  }

  const paused = await db.source.create({ data: { ownerId: created.user.id, url: "https://example.test/paused", name: "Release smoke paused source", type: "rss", status: "paused", capabilities: {} } });
  const { enqueue } = await import("../src/server/jobs");
  const job = await enqueue(created.user.id, "source.sync", { sourceId: paused.id });
  // Simulate a delivered broker message that no longer exists. No external provider is called.
  await db.jobOutbox.update({ where: { jobRunId: job.id }, data: { deliveredAt: new Date(Date.now() - 120_000) } });
  const checkHealth = () => {
    const checked = spawnSync(process.execPath, ["--import", "tsx", "scripts/check-runtime.ts"], { env: { ...process.env, OPC_HOST: "127.0.0.1", PORT: String(port) }, encoding: "utf8", timeout: 10_000, windowsHide: true });
    if (checked.error) throw checked.error;
    return { code: checked.status, status: JSON.parse(checked.stdout) };
  };
  assert.deepEqual(checkHealth(), { code: 1, status: { ok: false, web: true, database: true, worker: { ok: false, ageSeconds: null }, queue: { queued: 1, overdue: 0, recentFailures: 0 } } });
  await db.jobRun.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(Date.now() - 11 * 60_000) } });
  assert.equal(checkHealth().status.queue.overdue, 1, "An outdated standard job must count as overdue");
  const worker = spawn(process.execPath, ["--import", "tsx", "worker/index.ts"], { env: process.env, windowsHide: true, stdio: "pipe" });
  children.push(worker);
  let workerReady = false;
  worker.stdout?.on("data", chunk => { if (String(chunk).includes("OPC reader worker ready")) workerReady = true; });
  worker.stderr?.resume();
  worker.on("error", () => {});
  for (let attempt = 0; attempt < 40 && !workerReady && worker.exitCode === null; attempt++) await delay(500);
  assert.ok(workerReady, "Production worker did not become ready");
  let recovered = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const settled = await db.jobRun.findUniqueOrThrow({ where: { id: job.id } });
    if (settled.status === "failed") {
      assert.equal(settled.errorCode, "SOURCE_NOT_ACTIVE");
      assert.equal(settled.attempts, 1);
      recovered = true;
      break;
    }
    await delay(500);
  }
  assert.ok(recovered, "The worker did not recover and process the previously delivered job");
  const healthy = checkHealth();
  assert.equal(healthy.code, 0, "The runtime check must pass once the worker has picked up jobs");
  assert.equal(healthy.status.worker.ok, true);
  assert.deepEqual(healthy.status.queue, { queued: 0, overdue: 0, recentFailures: 1 });
  const review = await db.reviewSession.create({ data: { ownerId: created.user.id, cardId: "release-fixture", cardVersion: 1, cardRevision: 1, expiresAt: new Date(Date.now() + 300_000) } });
  const restore = new Client({ connectionString: url.toString() });
  await restore.connect();
  try {
    await restore.query("SET TIME ZONE 'Asia/Shanghai'");
    assert.equal((await pauseRestored(restore, new Date().toISOString())).reviewSessionsExpired, 1);
    const expired = await db.reviewSession.findUniqueOrThrow({ where: { id: review.id } });
    assert.ok(expired.expiresAt.getTime() <= Date.now(), "Restored review sessions must expire in a non-UTC database timezone");
  } finally { await restore.end(); }
  assert.ok(!serverLog.includes("Error:"), "Server emitted errors during release smoke test");
  console.log("Release smoke passed: login, sign-out, article state, request security, worker recovery, runtime health and restored session expiry.");
  if (interactive) {
    console.log("Isolated browser verification server: " + origin + "/login");
    console.log("Use the documented disposable fixture identity, then press Ctrl+C to stop and clean the test database.");
    await new Promise<void>(resolve => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
  }
  successful = true;
} finally {
  await proxy?.close();
  if (!successful) {
    mkdirSync(".local", { recursive: true });
    writeFileSync(".local/release-smoke.log", serverLog, { mode: 0o600 });
  }
  await Promise.all(children.map(child => new Promise<void>(resolve => {
    if (child.exitCode !== null) { resolve(); return; }
    const timeout = setTimeout(resolve, 5000);
    child.once("exit", () => { clearTimeout(timeout); resolve(); });
    child.kill();
  })));
  await db?.$disconnect();
  if (successful) await admin.query('DROP DATABASE "' + name + '" WITH (FORCE)');
  else console.log("Isolated release database retained for diagnosis: " + name);
  await admin.end();
  if (dirname(releaseState) === temporaryRoot && basename(releaseState).startsWith("opc-release-test-")) {
    rmSync(releaseState, { recursive: true, force: true });
  }
}
