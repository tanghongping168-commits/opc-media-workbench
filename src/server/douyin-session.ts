import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { DomainError } from "./errors";
import { localStateDirectory, projectRoot } from "./local-state";

export function douyinDirectory(ownerId: string) {
  return platformDirectory(ownerId, "douyin");
}
export function platformDirectory(ownerId: string, platform: "douyin" | "bilibili") {
  return join(localStateDirectory(), platform, createHash("sha256").update(ownerId).digest("hex").slice(0, 32));
}
export function browserExecutable() {
  const candidates = process.platform === "win32" ? ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe")] : process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"] : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  const path = candidates.find(path => existsSync(/* turbopackIgnore: true */ path));
  if (!path) throw new DomainError("DOUYIN_BROWSER_REQUIRED", "本机需要安装 Microsoft Edge 或 Google Chrome 才能连接抖音。", 503);
  return path;
}
export async function douyinConnection(ownerId: string) {
  return platformConnection(ownerId, "douyin");
}
export async function platformConnection(ownerId: string, platform: "douyin" | "bilibili") {
  const directory = platformDirectory(ownerId, platform);
  let savedAt: string | null = null, connected = false, open = false;
  try {
    const state = JSON.parse(await readFile(/* turbopackIgnore: true */ join(directory, "state.json"), "utf8"));
    connected = state.cookies?.some((cookie: { name: string; domain: string; expires: number }) => (platform === "douyin" ? ["sessionid", "sessionid_ss", "sid_guard"].includes(cookie.name) && /(^|\.)douyin\.com$/.test(cookie.domain) : cookie.name === "SESSDATA" && /(^|\.)bilibili\.com$/.test(cookie.domain)) && (cookie.expires === -1 || cookie.expires > Date.now() / 1000)) ?? false;
    const status = JSON.parse(await readFile(/* turbopackIgnore: true */ join(directory, "status.json"), "utf8"));
    savedAt = status.savedAt ?? null;
  } catch { /* No saved session yet. */ }
  try { const pid = Number(await readFile(/* turbopackIgnore: true */ join(directory, "browser.pid"), "utf8")); if (Number.isInteger(pid) && pid > 0) { process.kill(pid, 0); open = true; } } catch { /* Browser was closed. */ }
  return { connected, savedAt, open };
}
const launches = new Map<string, Promise<{ opened: boolean; existing: boolean }>>();
export async function openDouyinConnection(ownerId: string, target: string) {
  return openPlatformConnection(ownerId, "douyin", target);
}
export async function openPlatformConnection(ownerId: string, platform: "douyin" | "bilibili", target: string) {
  const key = platform + ":" + ownerId;
  const existing = launches.get(key);
  if (existing) return existing;
  const pending = launchPlatformConnection(ownerId, platform, target);
  launches.set(key, pending);
  try { return await pending; } finally { launches.delete(key); }
}
async function launchPlatformConnection(ownerId: string, platform: "douyin" | "bilibili", target: string) {
  const host = new URL(process.env.BETTER_AUTH_URL || "http://127.0.0.1:3000").hostname;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) throw new DomainError("DOUYIN_LOCAL_ONLY", "连接抖音需要在运行工作台的电脑上操作。", 409);
  if ((await platformConnection(ownerId, platform)).open) return { opened: true, existing: true };
  const directory = platformDirectory(ownerId, platform);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const script = resolve(projectRoot(), platform === "douyin" ? "scripts/douyin-login.mjs" : "scripts/bilibili-login.mjs");
  if (!existsSync(/* turbopackIgnore: true */ script)) throw new DomainError("DOUYIN_BROWSER_REQUIRED", "缺少本地抖音连接组件，请在完整项目中运行。", 503);
  const ready = join(directory, "browser-ready.json");
  await unlink(ready).catch(() => {});
  const child = spawn(process.execPath, [script, directory, browserExecutable(), target], { detached: true, windowsHide: true, stdio: "ignore" });
  await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", () => reject(new DomainError("DOUYIN_BROWSER_REQUIRED", "抖音连接窗口未能打开，请检查本机浏览器。", 503))); });
  child.unref();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    let status: { ready?: boolean; failed?: boolean } | undefined;
    try { status = JSON.parse(await readFile(/* turbopackIgnore: true */ ready, "utf8")); } catch { /* Browser is still starting. */ }
    if (status?.ready) return { opened: true, existing: false };
    if (status?.failed || child.exitCode !== null) break;
    await delay(200);
  }
  throw new DomainError("DOUYIN_BROWSER_REQUIRED", "抖音连接窗口未能打开，请检查本机浏览器后重试。", 503);
}
