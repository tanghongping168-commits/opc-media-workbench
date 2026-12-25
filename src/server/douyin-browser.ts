import type { Browser, Page, Response } from "playwright-core";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { DouyinCreator } from "@/contracts/douyin";
import { browserExecutable, douyinDirectory } from "./douyin-session";
import { parseDouyinLink, parseDouyinPage, douyinImage } from "./adapters/douyin";
import { safeFetch } from "./extraction/safe-fetch";
import { DomainError } from "./errors";
import { cachedDouyinVideo, rememberDouyinVideos } from "./douyin-video-cache";

type Session = { browser: Browser; page: Page; responses: Map<string, unknown>; replayCursor: string; failure: DomainError | null; idle?: ReturnType<typeof setTimeout> };
const sessions = new Map<string, Session>();
const accessError = () => new DomainError("DOUYIN_ACCESS_REQUIRED", "抖音没有提供作品列表。请点击“连接抖音”，在打开的窗口登录或完成验证，再回到这里重试。", 502);
async function openBrowser(ownerId: string) {
  const executablePath = browserExecutable();
  let browser: Browser;
  try { const { chromium } = await import("playwright-core"); browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true, timeout: 15000 }); }
  catch { throw new DomainError("DOUYIN_BROWSER_REQUIRED", "抖音采集浏览器未能启动，请检查本机 Edge 或 Chrome。", 503); }
  try {
    const state = join(douyinDirectory(ownerId), "state.json");
    const context = await browser.newContext({ ...(existsSync(/* turbopackIgnore: true */ state) ? { storageState: state } : {}), locale: "zh-CN", viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return { browser, page };
  } catch { await browser.close().catch(() => {}); throw accessError(); }
}
export async function closeDouyinSession(ownerId: string, secUid: string) {
  const key = ownerId + ":" + secUid, session = sessions.get(key);
  if (session) { sessions.delete(key); clearTimeout(session.idle); await session.browser.close().catch(() => {}); }
}
export async function readDouyinVideo(ownerId: string, externalId: string, signal: AbortSignal, fresh = false) {
  if (!/^\d{10,30}$/.test(externalId)) throw new DomainError("PLAYBACK_INVALID", "抖音视频标识无效。");
  const cached = fresh ? null : await cachedDouyinVideo(ownerId, externalId);
  if (cached) return cached;
  const { browser, page } = await openBrowser(ownerId);
  const abort = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [, response] = await Promise.all([
      page.goto("https://www.douyin.com/video/" + externalId, { waitUntil: "domcontentloaded", timeout: 20000 }),
      page.waitForResponse(response => { const url = new URL(response.url()); return url.hostname === "www.douyin.com" && url.pathname === "/aweme/v1/web/aweme/detail/" && url.searchParams.get("aweme_id") === externalId && response.ok(); }, { timeout: 30000 }),
    ]);
    const body = await response.body();
    if (body.length > 5_000_000) throw accessError();
    const raw = JSON.parse(body.toString("utf8"));
    if (raw.aweme_detail) await rememberDouyinVideos(ownerId, [raw.aweme_detail]).catch(() => {});
    return raw as unknown;
  } catch (error) { signal.throwIfAborted(); if (error instanceof DomainError) throw error; throw accessError(); }
  finally { signal.removeEventListener("abort", abort); await browser.close().catch(() => {}); }
}
async function createSession(ownerId: string, secUid: string, signal: AbortSignal) {
  const { browser, page } = await openBrowser(ownerId);
  const session: Session = { browser, page, responses: new Map(), replayCursor: "0", failure: null };
  sessions.set(ownerId + ":" + secUid, session);
  page.on("response", (response: Response) => {
    const url = new URL(response.url());
    if (url.hostname !== "www.douyin.com" || url.pathname !== "/aweme/v1/web/aweme/post/" || url.searchParams.get("sec_user_id") !== secUid) return;
    const cursor = url.searchParams.get("max_cursor") || "0";
    if (!response.ok()) { session.failure = accessError(); return; }
    void response.body().then(body => {
      if (body.length > 5_000_000) throw new Error("Response too large");
      const raw: unknown = JSON.parse(body.toString("utf8"));
      session.responses.set(cursor, raw);
      const rows = (raw as { aweme_list?: unknown }).aweme_list;
      if (Array.isArray(rows)) void rememberDouyinVideos(ownerId, rows).catch(() => {});
    }).catch(() => { session.failure = accessError(); });
  });
  const abort = () => { void closeDouyinSession(ownerId, secUid); };
  signal.addEventListener("abort", abort, { once: true });
  try { await page.goto("https://www.douyin.com/user/" + secUid, { waitUntil: "domcontentloaded", timeout: 30000 }); }
  catch { await closeDouyinSession(ownerId, secUid); signal.throwIfAborted(); throw accessError(); }
  finally { signal.removeEventListener("abort", abort); }
  return session;
}
// Observe requests made by Douyin's own page. Never treat a login wall or an empty HTML response as an empty video list.
export async function readDouyinPage(ownerId: string, secUid: string, cursor: string, signal: AbortSignal) {
  const key = ownerId + ":" + secUid;
  let session = sessions.get(key);
  if (session && (!session.browser.isConnected() || session.page.isClosed() || (cursor === "0" && !session.responses.has("0")))) {
    await closeDouyinSession(ownerId, secUid); session = undefined;
  }
  session ??= await createSession(ownerId, secUid, signal);
  clearTimeout(session.idle);
  const abort = () => { void closeDouyinSession(ownerId, secUid); };
  signal.addEventListener("abort", abort, { once: true });
  const deadline = Date.now() + 60000;
  try {
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (session.failure) throw session.failure;
      // Replaying from the top after a process restart is safe: saved pages are skipped by cursor and ingest deduplicates by video ID.
      while (session.responses.has(session.replayCursor)) {
        const seenCursor = session.replayCursor;
        const seen = parseDouyinPage(session.responses.get(seenCursor), secUid, seenCursor);
        session.responses.delete(seenCursor);
        session.replayCursor = seen.nextCursor;
        if (seenCursor === cursor) {
          session.idle = setTimeout(() => { void closeDouyinSession(ownerId, secUid); }, 120000);
          session.idle.unref();
          return seen;
        }
        if (!seen.hasNext) throw new DomainError("DOUYIN_HISTORY_CHANGED", "抖音作品分页发生变化，请在订阅设置中重新扫描。已导入的视频会保留。", 409);
      }
      const cards = session.page.locator('a[href*="/video/"], a[href*="modal_id="]');
      const count = await cards.count();
      if (count) await cards.last().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      await session.page.mouse.wheel(0, 1800);
      await delay(1200, undefined, { signal });
    }
    throw accessError();
  } catch (error) {
    await closeDouyinSession(ownerId, secUid);
    signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    throw accessError();
  } finally { signal.removeEventListener("abort", abort); }
}

export async function resolveDouyinLink(ownerId: string, input: string, signal: AbortSignal): Promise<{ kind: "user" | "search"; creators: DouyinCreator[]; keyword?: string }> {
  let link = parseDouyinLink(input);
  if (link.kind === "short") {
    const result = await safeFetch(link.url, { signal, timeoutMs: 15000, maxBytes: 2_000_000 });
    link = parseDouyinLink(result.finalUrl);
    if (link.kind === "short") throw new DomainError("DOUYIN_URL_INVALID", "分享链接未能定位到博主主页，请复制浏览器中的 /user/ 主页地址。");
  }
  if (link.kind === "user") return { kind: "user", creators: [{ secUid: link.secUid, url: link.url, name: "", avatarUrl: null }] };
  const { browser, page } = await openBrowser(ownerId);
  const abort = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  const creators = new Map<string, DouyinCreator>();
  const user = z.object({ sec_uid: z.string().regex(/^[\w-]{10,128}$/), nickname: z.string().min(1), avatar_thumb: z.object({ url_list: z.array(z.string()) }).optional() });
  const pending = new Set<Promise<void>>();
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.hostname !== "www.douyin.com" || !/\/search\/.*user|\/discover\/search/.test(url.pathname) || !response.ok()) return;
    const task = response.body().then(body => {
      if (body.length > 5_000_000) return;
      const raw = z.object({ status_code: z.literal(0), user_list: z.array(z.object({ user_info: z.unknown() })).max(100) }).safeParse(JSON.parse(body.toString("utf8")));
      if (!raw.success) return;
      for (const row of raw.data.user_list) {
        const parsed = user.safeParse(row.user_info);
        if (parsed.success && creators.size < 30) { const info = parsed.data; creators.set(info.sec_uid, { secUid: info.sec_uid, name: info.nickname.slice(0, 120), url: "https://www.douyin.com/user/" + info.sec_uid, avatarUrl: douyinImage(info.avatar_thumb?.url_list[0]) }); }
      }
    }).catch(() => {}).finally(() => pending.delete(task));
    pending.add(task);
  });
  try {
    await page.goto(link.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    const deadline = Date.now() + 15000;
    while (!creators.size && Date.now() < deadline) {
      signal.throwIfAborted();
      const anchors = await page.locator('a[href*="/user/"]').evaluateAll(links => links.slice(0, 60).map(a => ({ url: (a as HTMLAnchorElement).href, name: (a.textContent || "").trim().slice(0, 120) })));
      for (const anchor of anchors) {
        try { const parsed = parseDouyinLink(anchor.url); if (parsed.kind === "user" && anchor.name) creators.set(parsed.secUid, { secUid: parsed.secUid, url: parsed.url, name: anchor.name, avatarUrl: null }); } catch { /* Ignore navigation links unrelated to a creator. */ }
      }
      if (!creators.size) await delay(500, undefined, { signal });
    }
    await Promise.allSettled(pending);
    if (!creators.size) throw accessError();
    return { kind: "search", keyword: link.keyword, creators: [...creators.values()].slice(0, 30) };
  } catch (error) { signal.throwIfAborted(); if (error instanceof DomainError) throw error; throw accessError(); }
  finally { signal.removeEventListener("abort", abort); await browser.close().catch(() => {}); }
}
