import type { Prisma } from "@/generated/prisma/client";
import {
  inboxContentTypes,
  inboxSettings,
  INBOX_PAGE_SIZE,
  MAX_INBOX_SETTINGS,
  type InboxBatch,
  type InboxFilter,
  type InboxPageData,
  type InboxSettingsChange,
} from "@/contracts/inbox";
import { db } from "../db";
import { DomainError } from "../errors";
import { activeContentWhere } from "../retention";
import { lockOwner, notFound } from "./common";

async function readSettings(tx: Prisma.TransactionClient, ownerId: string) {
  const row = await tx.preference.findUnique({ where: { ownerId }, select: { inboxConfig: true } });
  return inboxSettings.parse(row?.inboxConfig ?? {});
}

export async function getInboxPreferences(ownerId: string) {
  const [settings, sources] = await Promise.all([
    readSettings(db, ownerId),
    db.source.findMany({
      where: { ownerId },
      select: { id: true, name: true, type: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  ]);
  return { ...settings, sources };
}

export async function updateInboxPreferences(ownerId: string, change: InboxSettingsChange) {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, ownerId, "inbox-settings");
    const settings = await readSettings(tx, ownerId);
    if (change.action === "saveFilter") {
      const existing = settings.filters.find((entry) => entry.name.toLowerCase() === change.name.toLowerCase());
      const entry = { id: existing?.id ?? crypto.randomUUID(), name: change.name, filter: change.filter };
      if (existing) settings.filters = settings.filters.map((filter) => filter.id === existing.id ? entry : filter);
      else settings.filters.push(entry);
    } else if (change.action === "removeFilter") {
      settings.filters = settings.filters.filter((filter) => filter.id !== change.id);
    } else if (change.action === "addRule") {
      const existing = settings.rules.find((rule) => rule.kind === change.rule.kind && rule.text.toLowerCase() === change.rule.text.toLowerCase());
      if (existing) existing.enabled = true;
      else settings.rules.push({ ...change.rule, id: crypto.randomUUID(), enabled: true });
    } else if (change.action === "removeRule") {
      settings.rules = settings.rules.filter((rule) => rule.id !== change.id);
    } else {
      const rule = settings.rules.find((rule) => rule.id === change.id);
      if (!rule) throw notFound();
      rule.enabled = change.enabled;
    }
    if (settings.filters.length > MAX_INBOX_SETTINGS || settings.rules.length > MAX_INBOX_SETTINGS) {
      throw new DomainError("INBOX_SETTINGS_LIMIT", `可保存 ${MAX_INBOX_SETTINGS} 个筛选和 ${MAX_INBOX_SETTINGS} 条规则。`);
    }
    await tx.preference.upsert({
      where: { ownerId },
      create: { ownerId, inboxConfig: settings },
      update: { inboxConfig: settings },
      select: { ownerId: true },
    });
    return settings;
  });
}

// PostgreSQL LIKE treats %, _ and backslash as syntax. Rules match literal text.
const containsLiteral = (text: string) => ({ contains: text.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const });

export async function getInbox(ownerId: string, filter: InboxFilter, page: number): Promise<InboxPageData> {
  return db.$transaction(async (tx) => {
    const settings = await readSettings(tx, ownerId);
    const enabledRules = settings.rules.filter((rule) => rule.enabled);
    const folded = enabledRules.filter((rule) => rule.kind === "foldTitle").map((rule) => ({ title: containsLiteral(rule.text) }));
    const prioritized = enabledRules.filter((rule) => rule.kind === "pinAuthor").map((rule) => ({ author: containsLiteral(rule.text) }));
    const state: Prisma.ContentItemWhereInput = filter.queue === "later"
      ? { state: { is: { ownerId, archived: false, later: true } } }
      : { OR: [{ state: { is: null } }, { state: { is: { ownerId, archived: false, readState: "unread" } } }] };
    const base: Prisma.ContentItemWhereInput = {
      ownerId,
      type: filter.type ?? { in: [...inboxContentTypes] },
      AND: [activeContentWhere(), state],
      ...(filter.sourceId ? { sources: { some: { sourceId: filter.sourceId, source: { ownerId } } } } : {}),
    };
    const visible: Prisma.ContentItemWhereInput = !filter.showFolded && folded.length ? { AND: [base, { NOT: { OR: folded } }] } : base;
    const pinnedWhere: Prisma.ContentItemWhereInput = { AND: [visible, { OR: prioritized }] };
    const [total, foldedCount, pinnedCount] = await Promise.all([
      tx.contentItem.count({ where: visible }),
      folded.length ? tx.contentItem.count({ where: { AND: [base, { OR: folded }] } }) : 0,
      prioritized.length ? tx.contentItem.count({ where: pinnedWhere }) : 0,
    ]);
    const load = (where: Prisma.ContentItemWhereInput, skip: number, take: number) => tx.contentItem.findMany({
      where,
      skip,
      take,
      orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { collectedAt: "desc" }, { id: "desc" }],
      select: {
        id: true, type: true, platform: true, title: true, author: true, publishedAt: true,
        state: { select: { readState: true } },
        sources: { where: { source: { ownerId } }, select: { source: { select: { name: true } } }, orderBy: { sourceId: "asc" }, take: 3 },
      },
    });
    const offset = (page - 1) * INBOX_PAGE_SIZE;
    const pinnedItems = offset < pinnedCount ? await load(pinnedWhere, offset, INBOX_PAGE_SIZE) : [];
    const remaining = INBOX_PAGE_SIZE - pinnedItems.length;
    const ordinaryWhere: Prisma.ContentItemWhereInput = pinnedCount
      ? { AND: [visible, { OR: [{ author: null }, { NOT: { OR: prioritized } }] }] }
      : visible;
    const ordinaryItems = remaining ? await load(ordinaryWhere, Math.max(0, offset - pinnedCount), remaining) : [];
    const items = [...pinnedItems, ...ordinaryItems].map(({ state, sources, publishedAt, ...item }, index) => ({
      ...item,
      publishedAt: publishedAt?.toISOString() ?? null,
      sourceNames: [...new Set(sources.map(({ source }) => source.name))],
      read: !!state && state.readState !== "unread",
      pinned: index < pinnedItems.length,
    }));
    return { items, total, pages: Math.ceil(total / INBOX_PAGE_SIZE), foldedCount };
  }, { isolationLevel: "RepeatableRead" });
}

export async function updateInboxItems(ownerId: string, batch: InboxBatch) {
  const ids = [...new Set(batch.ids)];
  const change = {
    read: { readState: "read" },
    unread: { readState: "unread" },
    addLater: { later: true },
    removeLater: { later: false },
  }[batch.action];
  return db.$transaction(async (tx) => {
    await lockOwner(tx, ownerId, "collection");
    const count = await tx.contentItem.count({ where: {
      ownerId, id: { in: ids }, type: { in: [...inboxContentTypes] }, ...activeContentWhere(),
    } });
    if (count !== ids.length) throw notFound();
    await tx.itemState.createMany({ data: ids.map((itemId) => ({ itemId, ownerId })), skipDuplicates: true });
    const updated = await tx.itemState.updateMany({ where: { ownerId, itemId: { in: ids } }, data: change });
    if (updated.count !== ids.length) throw notFound();
    return { updated: updated.count };
  });
}
