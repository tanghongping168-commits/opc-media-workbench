import type { Prisma } from "@/generated/prisma/client";
import { biliCursor } from "@/contracts/bilibili";
import { douyinCursor } from "@/contracts/douyin";
import { rssCapabilities } from "@/contracts/sources";
import { portablePlatform, portableSubscription, type PortableSubscription, type SubscriptionTransferInput, type TransferFormat, type TransferRow } from "@/contracts/subscription-transfer";
import { readYoutubeCursor, youtubeCursor } from "@/contracts/youtube";
import { xSelections } from "@/contracts/x";
import { parseBilibiliUid } from "../adapters/bilibili";
import { parseDouyinLink } from "../adapters/douyin";
import { weiboUid } from "../adapters/weibo";
import { xHandle } from "../adapters/x";
import { parseYoutubeChannelLink } from "../adapters/youtube";
import { db } from "../db";
import { canonicalUrl } from "../domain/url";
import { DomainError } from "../errors";
import { ensureVideoCategory } from "../video-categories";
import { readXCursor } from "../x-reader";
import { lockOwner } from "./common";

type Platform = PortableSubscription["type"];
const platforms = portablePlatform.options;
const defaultFolder: Record<Platform, string> = {
  rss: "未分组",
  bilibili: "未分类",
  douyin: "未分类",
  youtube: "未分类",
  x: "X 关注",
  weibo: "微博关注",
};
const videoCapabilities = {
  supportsAuthorUpdates: true,
  supportsHistory: true,
  supportsEmbed: true,
  supportsTranscript: false,
};

function subscriptionAddress(type: Platform, value: string) {
  switch (type) {
    case "rss":
      return { url: canonicalUrl(value), account: "" };
    case "bilibili": {
      const account = parseBilibiliUid(value);
      return { url: "https://space.bilibili.com/" + account, account };
    }
    case "douyin": {
      const link = parseDouyinLink(value);
      if (link.kind !== "user") throw new DomainError("DOUYIN_SELECT_CREATOR", "请使用抖音博主主页。");
      return { url: link.url, account: link.secUid };
    }
    case "youtube": {
      const url = parseYoutubeChannelLink(value);
      const account = /^https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})$/.exec(url)?.[1];
      if (!account) throw new DomainError("YOUTUBE_LINK_INVALID", "迁移文件需要包含 /channel/ 的 YouTube 频道地址。");
      return { url, account };
    }
    case "x": {
      const account = xHandle(value);
      return { url: "https://x.com/" + account, account };
    }
    case "weibo": {
      const account = weiboUid(value);
      return { url: "https://weibo.com/u/" + account, account };
    }
  }
}

function prepare(ownerId: string, entry: PortableSubscription): Prisma.SourceCreateManyInput {
  const { type } = entry;
  const { url, account } = subscriptionAddress(type, entry.url);
  const data = {
    ownerId,
    url,
    type,
    name: entry.name || account || new URL(url).hostname,
    folder: entry.folder || defaultFolder[type],
    intervalMin: entry.intervalMin ?? 60,
    historyDays: entry.historyDays ?? 365,
    status: entry.status ?? "active",
  };
  switch (type) {
    case "rss":
      return { ...data, capabilities: rssCapabilities };
    case "bilibili":
      return { ...data, capabilities: videoCapabilities, cursor: biliCursor.parse({ uid: account }) };
    case "douyin":
      return { ...data, capabilities: videoCapabilities, cursor: douyinCursor.parse({ secUid: account }) };
    case "youtube":
      return { ...data, capabilities: videoCapabilities, cursor: youtubeCursor.parse({ channelId: account, sections: entry.youtubeSections }) };
    case "x":
    case "weibo": {
      const selections = xSelections.parse({ postKinds: entry.postKinds, mediaKinds: entry.mediaKinds, days: entry.historyDays, interval: entry.intervalMin });
      const weibo = type === "weibo";
      return {
        ...data,
        historyDays: selections.days,
        intervalMin: selections.interval,
        capabilities: { supportsAuthorUpdates: true, supportsHistory: weibo, supportsPublicPage: !weibo, videoPlayback: "source_dependent" },
        cursor: readXCursor({ ...selections, handle: account, coverage: weibo ? "weibo_session" : "public_page" }),
      };
    }
  }
}

function assess(ownerId: string, input: SubscriptionTransferInput) {
  const seen = new Set<string>();
  const drafts: Prisma.SourceCreateManyInput[] = [];
  const rows = input.entries.map((value, index): TransferRow => {
    const line = index + 1;
    const entry = portableSubscription.safeParse(value);
    if (!entry.success || (input.format === "opml") !== (entry.data.type === "rss")) {
      return { line, state: "invalid", message: "订阅格式或字段无效。" };
    }
    try {
      const draft = prepare(ownerId, entry.data);
      const row = {
        line,
        name: draft.name,
        url: draft.url,
        folder: draft.folder ?? defaultFolder[entry.data.type],
        intervalMin: draft.intervalMin ?? 60,
        paused: draft.status === "paused",
      };
      if (seen.has(draft.url)) return { ...row, state: "duplicate", message: "文件中重复。" };
      seen.add(draft.url);
      drafts.push(draft);
      return { ...row, state: "ready" };
    } catch (error) {
      return {
        line,
        state: "invalid",
        message: error instanceof DomainError ? error.message : "订阅地址或刷新设置无效。",
      };
    }
  });
  return { drafts, rows };
}

export async function transferSubscriptions(ownerId: string, input: SubscriptionTransferInput) {
  const { drafts, rows } = assess(ownerId, input);
  if (input.mode === "preview") {
    const existing = drafts.length ? await db.source.findMany({
      where: { ownerId, url: { in: drafts.map(draft => draft.url) } },
      select: { url: true },
    }) : [];
    const existingUrls = new Set(existing.map(source => source.url));
    return { rows: rows.map((row): TransferRow => row.state === "ready" && existingUrls.has(row.url)
      ? { ...row, state: "duplicate", message: "已订阅，保留原设置。" }
      : row) };
  }

  const imported = await db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    if (!drafts.length) return [];
    const sources = await tx.source.createManyAndReturn({
      data: drafts,
      skipDuplicates: true,
      select: { url: true, type: true, folder: true },
    });
    const folders = new Set(sources.filter(source => source.type !== "rss").map(source => source.folder));
    for (const folder of folders) await ensureVideoCategory(tx, ownerId, folder);
    return sources;
  }, { timeout: 30_000 });
  const importedUrls = new Set(imported.map(source => source.url));
  return { rows: rows.map((row): TransferRow => {
    if (row.state !== "ready") return row;
    if (importedUrls.has(row.url)) return { ...row, state: "imported" };
    return { ...row, state: "duplicate", message: "已订阅，保留原设置。" };
  }) };
}

function xmlAttribute(value: string) {
  const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\t": "&#9;", "\r": "&#13;", "\n": "&#10;" };
  return Array.from(value, char => {
    const point = char.codePointAt(0)!;
    if ((point < 32 && !(char in escapes)) || point === 0xFFFE || point === 0xFFFF) return "";
    return escapes[char] ?? char;
  }).join("");
}

function formatOpml(entries: PortableSubscription[]) {
  const folders = new Map<string, string[]>();
  for (const entry of entries) {
    const folder = entry.folder || defaultFolder.rss;
    const rows = folders.get(folder) ?? [];
    rows.push(`      <outline text="${xmlAttribute(entry.name || entry.url)}" type="rss" xmlUrl="${xmlAttribute(entry.url)}" opcInterval="${entry.intervalMin ?? 60}" opcHistory="${entry.historyDays ?? 365}" opcStatus="${entry.status ?? "active"}"/>`);
    folders.set(folder, rows);
  }
  const groups = [...folders].map(([folder, rows]) => [`    <outline text="${xmlAttribute(folder)}">`, ...rows, "    </outline>"].join("\n"));
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', "  <head><title>OPC 文章订阅</title></head>", "  <body>", ...groups, "  </body>", "</opml>", ""].join("\n");
}

export async function exportSubscriptions(ownerId: string, format: TransferFormat) {
  const sources = await db.source.findMany({
    where: { ownerId, type: { in: format === "opml" ? ["rss"] : platforms.filter(platform => platform !== "rss") } },
    orderBy: [{ folder: "asc" }, { name: "asc" }, { id: "asc" }],
    select: { type: true, url: true, name: true, folder: true, intervalMin: true, historyDays: true, status: true, cursor: true },
  });
  const entries = sources.map(source => {
    const type = portablePlatform.parse(source.type);
    const { url } = subscriptionAddress(type, source.url);
    const social = type === "x" || type === "weibo" ? xSelections.safeParse(source.cursor) : null;
    return portableSubscription.parse({
      type, url,
      name: source.name,
      folder: source.folder,
      intervalMin: social?.data?.interval ?? source.intervalMin,
      historyDays: social?.data?.days ?? source.historyDays,
      status: source.status === "paused" ? "paused" : "active",
      ...(type === "youtube" ? { youtubeSections: readYoutubeCursor(source.cursor).sections } : {}),
      ...(social?.success ? { postKinds: social.data.postKinds, mediaKinds: social.data.mediaKinds } : {}),
    });
  });
  return format === "opml" ? formatOpml(entries) : JSON.stringify({ version: 1, subscriptions: entries }, null, 2) + "\n";
}
