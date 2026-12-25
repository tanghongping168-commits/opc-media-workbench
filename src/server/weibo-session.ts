import { randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir, link, rename, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { DomainError } from "./errors";
import { safeFetch } from "./extraction/safe-fetch";
import { localStateDirectory } from "./local-state";

const cookieValue = z.string().max(8192).refine(value => !/[\s;\r\n\x00]/.test(value));
export const weiboCookies = z.object({ SUB: cookieValue.min(1), SUBP: cookieValue.optional(), "XSRF-TOKEN": cookieValue.optional(), ALF: cookieValue.optional(), SCF: cookieValue.optional(), WBPSESS: cookieValue.optional() });
const bindingSchema = z.object({ ownerId: z.string().min(1) });
const sessionSchema = bindingSchema.extend({ cookies: weiboCookies });

async function readLocalJson(name: string): Promise<unknown> {
  try { return JSON.parse(await readFile(/* turbopackIgnore: true */ resolve(localStateDirectory(), name), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new DomainError("WEIBO_SESSION_UNAVAILABLE", "暂时无法读取本机微博连接，请重试。", 503);
  }
}

async function savedSession() {
  const stored = await readLocalJson("weibo-session.json");
  return stored === undefined ? null : sessionSchema.parse(stored);
}

async function legacyBinding() {
  const stored = await readLocalJson("weibo-connection.json");
  return stored === undefined ? null : bindingSchema.parse(stored);
}

export async function weiboSession(ownerId: string) {
  try {
    const session = await savedSession();
    if (session) return session.ownerId === ownerId ? session.cookies : null;
    if ((await legacyBinding())?.ownerId !== ownerId) return null;
    return weiboCookies.parse(await readLocalJson("weibo-cookies.json"));
  } catch { return null; }
}

function assertOwnConnection(ownerId: string, binding: { ownerId: string } | null) {
  if (binding && binding.ownerId !== ownerId) {
    throw new DomainError("WEIBO_SESSION_OWNED", "这台电脑的微博连接属于其他工作台账号。", 409);
  }
}

export async function saveWeiboSession(ownerId: string, raw: unknown) {
  const current = await savedSession();
  assertOwnConnection(ownerId, current ?? await legacyBinding());
  const importLocal = raw && typeof raw === "object" && "fromLocalFile" in raw && raw.fromLocalFile === true;
  const cookies = weiboCookies.parse(importLocal ? await readLocalJson("weibo-cookies.json") : raw);
  const contents = JSON.stringify({ ownerId, cookies });
  const directory = localStateDirectory();
  const path = resolve(directory, "weibo-session.json");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Keep the owner and credentials together. A reader sees one complete version.
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, contents, { flag: "wx", mode: 0o600 });
    if (!current) {
      try {
        // An exclusive link publishes the full record without replacing an existing owner.
        await link(temporary, path);
        return { connected: true };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const winner = await savedSession();
        if (!winner) throw new DomainError("WEIBO_SESSION_UNAVAILABLE", "微博连接正在保存，请重试。", 503);
        assertOwnConnection(ownerId, winner);
      }
    }
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return { connected: true };
}
export async function readWeiboJson(ownerId: string, path: string, signal?: AbortSignal) {
  const cookies = await weiboSession(ownerId);
  if (!cookies) throw new DomainError("WEIBO_LOGIN_REQUIRED", "微博需要登录后读取贴文，请在连接微博中导入本机 Cookie。", 409);
  if (!/^\/(?:profile\/info|statuses\/(?:mymblog|longtext))\?/.test(path)) throw new DomainError("WEIBO_PATH_INVALID", "微博接口路径不受支持。");
  const response = await safeFetch("https://weibo.com/ajax" + path, { signal, maxBytes: 6_000_000, timeoutMs: 25000, redirects: 4, headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", Referer: "https://weibo.com/", Cookie: Object.entries(cookies).filter(([, value]) => value).map(([name, value]) => name + "=" + value).join("; "), ...(cookies["XSRF-TOKEN"] ? { "X-XSRF-TOKEN": cookies["XSRF-TOKEN"] } : {}) } });
  if (!response.contentType.includes("json") || new URL(response.finalUrl).hostname !== "weibo.com") throw new DomainError("WEIBO_LOGIN_REQUIRED", "微博没有返回贴文数据，请检查 Cookie 是否有效或在微博完成验证。", 409);
  try { return JSON.parse(response.text) as unknown; } catch { throw new DomainError("WEIBO_RESPONSE_INVALID", "微博返回数据无法识别，已获取内容保留。", 502); }
}
