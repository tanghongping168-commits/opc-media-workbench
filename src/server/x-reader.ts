import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { xMatches, xSelections, type XFeed, type XPublicPage, type XSourceView } from "@/contracts/x";
import { db } from "./db";
import { readXPublicPage, xHandle } from "./adapters/x";
import { assertLease, finish, type Tx, type JobPayload } from "./jobs";
import { lockOwner } from "./services/common";
import { DomainError } from "./errors";
import { activeContentWhere } from "./retention";
import { readXTimeline } from "./x-session";
import { readWeiboPage, weiboUid } from "./adapters/weibo";
import { ensureVideoCategory } from "./video-categories";
import { postView } from "./post-view";

const cursorSchema = xSelections.extend({
  handle: z.string(), avatarUrl: z.string().nullable().default(null), generation: z.number().int().default(0),
  rawCount: z.number().int().default(0), matchedCount: z.number().int().default(0),
  coverage: z.enum(["public_page", "authenticated_timeline", "weibo_session"]).default("public_page"),
  historyCursor: z.string().max(4096).nullable().default(null), historyPages: z.number().int().nonnegative().default(0),
});
export const readXCursor = (value: unknown) => cursorSchema.parse(value);
type Source = Awaited<ReturnType<typeof db.source.findFirstOrThrow>>;
function sourceView(source: Source, postCount: number): XSourceView {
  const cursor = readXCursor(source.cursor);
  const { historyCursor, ...visible } = cursor;
  return { ...visible, avatarUrl: source.type === "weibo" && cursor.avatarUrl ? "/api/posts/avatar?sourceId=" + encodeURIComponent(source.id) : cursor.avatarUrl, platform: source.type as "x" | "weibo", folder: source.folder, health: source.health, historyPending: !!historyCursor, id: source.id, name: source.name, url: source.url, status: source.status, lastError: source.lastError, lastSuccessAt: source.lastSuccessAt?.toISOString() || null, postCount };
}
async function savePage(tx: Tx, ownerId: string, source: Source, page: XPublicPage, generation: number) {
  await lockOwner(tx, ownerId, "collection");
  const live = await tx.source.findFirst({ where: { id: source.id, ownerId, type: { in: ["x", "weibo"] }, status: "active" } });
  if (!live) throw new DomainError("SOURCE_NOT_ACTIVE", "X 订阅已暂停或不存在。", 409);
  const cursor = readXCursor(live.cursor);
  if (cursor.generation !== generation) throw new DomainError("SOURCE_CHANGED", "订阅设置已更新，本次过期结果未保存。", 409);
  const matched = page.posts.filter(post => xMatches(post, cursor));
  let inserted = 0;
  for (const post of matched) {
    const metadata = { [source.type === "x" ? "x" : "post"]: post } as Prisma.InputJsonValue;
    const item = await tx.contentItem.upsert({
      where: { ownerId_platform_externalId: { ownerId, platform: source.type, externalId: post.postId } },
      create: { ownerId, platform: source.type, type: "post", externalId: post.postId, canonicalUrl: post.url, originalUrl: post.url, title: post.text.slice(0, 120) || "贴文", description: post.text, author: post.author, coverUrl: post.media[0]?.poster || post.quote?.media[0]?.poster || null, publishedAt: post.publishedAt ? new Date(post.publishedAt) : null, textStatus: "available", metrics: metadata, tags: [], state: { create: { ownerId } } },
      update: { title: post.text.slice(0, 120) || "X 帖子", description: post.text, author: post.author, publishedAt: post.publishedAt ? new Date(post.publishedAt) : null, metrics: metadata, lastObservedAt: new Date(), expiredAt: null },
      select: { id: true, collectedAt: true },
    });
    const linked = await tx.itemSource.findUnique({ where: { itemId_sourceId: { itemId: item.id, sourceId: source.id } } });
    if (!linked) inserted++;
    await tx.itemSource.upsert({ where: { itemId_sourceId: { itemId: item.id, sourceId: source.id } }, create: { itemId: item.id, sourceId: source.id }, update: { lastObservedAt: new Date() } });
  }
  await tx.source.update({ where: { id: source.id }, data: {
    name: page.profile.name, health: "ready", lastError: null, lastAttemptAt: new Date(), lastSuccessAt: new Date(), nextCheckAt: new Date(Date.now() + (page.history?.nextCursor ? 60_000 : cursor.interval * 60000)),
    capabilities: { supportsAuthorUpdates: true, supportsHistory: page.coverage !== "public_page", supportsPublicPage: source.type === "x", videoPlayback: "source_dependent" },
    cursor: { ...cursor, handle: page.profile.handle, avatarUrl: page.profile.avatarUrl, rawCount: page.posts.length, matchedCount: matched.length, generation: generation + 1, coverage: page.coverage, historyCursor: page.history?.nextCursor || null, historyPages: page.history ? (cursor.historyCursor ? cursor.historyPages : 0) + page.history.pageCount : 0 },
  } });
  return { discovered: page.posts.length, matched: matched.length, inserted, outsideSelection: page.posts.length - matched.length, coverage: page.coverage, historyPending: !!page.history?.nextCursor };
}
export async function collectXSource(ownerId: string, sourceId: string, signal?: AbortSignal, lease?: { id: string; fencingToken: number }) {
  const source = await db.source.findFirst({ where: { id: sourceId, ownerId, type: { in: ["x", "weibo"] }, status: "active" } });
  if (!source) throw new DomainError("SOURCE_NOT_ACTIVE", "X 订阅已暂停或不存在。", 404);
  const before = readXCursor(source.cursor);
  try {
    const page = source.type === "weibo" ? await readWeiboPage(ownerId, before.handle, before, before.historyCursor, signal) : await readXTimeline(ownerId, before.handle, before, before.historyCursor, signal) || await readXPublicPage(before.handle, signal);
    signal?.throwIfAborted();
    return await db.$transaction(async tx => {
      if (lease) await assertLease(tx, lease.id, lease.fencingToken);
      const result = await savePage(tx, ownerId, source, page, before.generation);
      if (lease) await finish(tx, lease.id, lease.fencingToken, result);
      return result;
    }, { timeout: 30000 });
  } catch (error) {
    // A failed request never erases posts or claims that the history was fully read.
    if (!(error instanceof DomainError && ["SOURCE_CHANGED", "JOB_CANCELLED", "SOURCE_NOT_ACTIVE"].includes(error.code))) {
      await db.source.updateMany({ where: { id: source.id, ownerId, cursor: { path: ["generation"], equals: before.generation } }, data: { health: "degraded", lastAttemptAt: new Date(), lastError: error instanceof DomainError ? error.message : "X 公开页面读取失败，请稍后重试。" } });
    }
    throw error;
  }
}
export async function addXSubscription(ownerId: string, input: { url: string } & z.infer<typeof xSelections>, signal?: AbortSignal) {
  const handle = xHandle(input.url), url = "https://x.com/" + handle;
  const page = await readXTimeline(ownerId, handle, input, null, signal) || await readXPublicPage(handle, signal);
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const source = await tx.source.upsert({ where: { ownerId_url: { ownerId, url } }, create: { ownerId, url, name: page.profile.name, type: "x", folder: "X 关注", historyDays: input.days, intervalMin: input.interval, capabilities: { supportsAuthorUpdates: true, supportsHistory: false, supportsPublicPage: true, videoPlayback: "source_dependent" }, cursor: cursorSchema.parse({ ...input, handle, avatarUrl: page.profile.avatarUrl }) }, update: {} });
    if (source.type !== "x") throw new DomainError("SOURCE_CONFLICT", "该链接已被其他类型的来源使用。", 409);
    if (source.status !== "active") return { sourceId: source.id, paused: true, discovered: 0, matched: 0, inserted: 0 };
    const result = await savePage(tx, ownerId, source, page, readXCursor(source.cursor).generation);
    return { sourceId: source.id, paused: false, ...result };
  }, { timeout: 30000 });
}
export async function xFeed(ownerId: string, platforms = ["x"]): Promise<XFeed> {
  const sources = await db.source.findMany({ where: { ownerId, type: { in: platforms }, status: { in: ["active", "paused"] } }, orderBy: { createdAt: "desc" } });
  const items = await db.contentItem.findMany({ where: { ownerId, platform: { in: platforms }, type: "post", ...activeContentWhere(), sources: { some: { source: { ownerId, type: { in: platforms }, status: { in: ["active", "paused"] } } } } }, include: { state: true, sources: { select: { sourceId: true } } }, orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }], take: 1000 });
  return {
    sources: sources.map(source => sourceView(source, items.filter(item => item.sources.some(link => link.sourceId === source.id)).length)),
    posts: items.map(postView).filter(post => post !== null),
  };
}
export async function addPostSubscription(ownerId: string, input: { url: string } & z.infer<typeof xSelections>, signal?: AbortSignal) {
  if (!/^https:\/\/(?:www\.)?weibo\.com\//i.test(input.url)) return addXSubscription(ownerId, input, signal);
  const handle = weiboUid(input.url), url = "https://weibo.com/u/" + handle;
  const source = await db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    await ensureVideoCategory(tx, ownerId, "微博关注");
    return tx.source.upsert({ where: { ownerId_url: { ownerId, url } }, create: { ownerId, url, name: "微博用户 " + handle, type: "weibo", folder: "微博关注", historyDays: input.days, intervalMin: input.interval, health: "pending", capabilities: { supportsHistory: true, supportsAuthorUpdates: true, videoPlayback: "source_dependent" }, cursor: cursorSchema.parse({ ...input, handle, coverage: "weibo_session" }) }, update: {} });
  });
  if (source.type !== "weibo") throw new DomainError("SOURCE_CONFLICT", "该链接已被其他来源使用。", 409);
  if (source.status !== "active") return { sourceId: source.id, paused: true, discovered: 0, matched: 0, inserted: 0 };
  try { return { sourceId: source.id, paused: false, ...await collectXSource(ownerId, source.id, signal) }; }
  catch (error) { if (error instanceof DomainError && error.code === "WEIBO_LOGIN_REQUIRED") return { sourceId: source.id, discovered: 0, matched: 0, inserted: 0, loginRequired: true }; throw error; }
}
export async function syncX(job: { id: string; ownerId: string; fencingToken: number; payload: unknown }, signal: AbortSignal) {
  const sourceId = (job.payload as JobPayload).sourceId;
  if (!sourceId) throw new DomainError("SOURCE_NOT_ACTIVE", "X 来源不存在。", 404);
  return collectXSource(job.ownerId, sourceId, signal, job);
}
