import { z } from "zod";
import { db } from "../db";
import { DomainError } from "../errors";
import { input, notFound } from "./common";
import { activeContentWhere } from "../retention";
import { postView } from "../post-view";
import { searchContent } from "./search";
const preferences = z
  .object({
    theme: z.enum(["light", "dark", "system"]).optional(),
    motion: z.enum(["full", "reduced", "system"]).optional(),
    density: z.enum(["comfortable", "compact"]).optional(),
    sidebarOpen: z.boolean().optional(),
    readerWidth: z.number().int().min(480).max(1100).optional(),
  })
  .strict();
const preferenceFields = { theme: true, motion: true, density: true, sidebarOpen: true, readerWidth: true } as const;
const defaultPreferences = { theme: "system", motion: "system", density: "comfortable", sidebarOpen: true, readerWidth: 720 };
export async function workspace(
  request: Request,
  ownerId: string,
  parts: string[],
) {
  const [name, id, action] = parts,
    url = new URL(request.url);
  if (name === "preferences" && parts.length === 1) {
    if (request.method === "GET") {
      return await db.preference.findUnique({ where: { ownerId }, select: preferenceFields }) ?? defaultPreferences;
    }
    if (request.method !== "PATCH")
      throw new DomainError("METHOD_NOT_ALLOWED", "不支持此方法。", 405);
    const data = await input(request, preferences);
    return db.preference.upsert({
      where: { ownerId },
      create: { ownerId, ...data },
      update: data,
      select: preferenceFields,
    });
  }
  if (name === "search" && parts.length === 1) {
    if (request.method !== "GET")
      throw new DomainError("METHOD_NOT_ALLOWED", "不支持此方法。", 405);
    const q = url.searchParams.get("q")?.trim().slice(0, 120);
    return { items: q ? await searchContent(ownerId, q) : [] };
  }
  if (
    name === "items" &&
    id &&
    parts.length <= 3 &&
    (!action || action === "versions")
  ) {
    if (request.method !== "GET")
      throw new DomainError("METHOD_NOT_ALLOWED", "不支持此方法。", 405);
    const item = await db.contentItem.findFirst({
      where: { id, ownerId, ...activeContentWhere() },
      include: {
        state: true,
        sources: {
          include: {
            source: {
              select: { id: true, name: true, folder: true, url: true },
            },
          },
        },
      },
    });
    if (!item) throw notFound();
    if (action === "versions")
      return db.contentVersion.findMany({
        where: { itemId: id, ownerId },
        orderBy: { fetchedAt: "desc" },
      });
    if (item.type === "post") return { ...item, version: null, post: postView(item) };
    const selectedVersion = url.searchParams.get("version");
    const version = await db.contentVersion.findFirst({
      where: {
        itemId: id,
        ownerId,
        ...(selectedVersion ? { id: selectedVersion } : {}),
      },
      orderBy: { fetchedAt: "desc" },
    });
    if (selectedVersion && !version) throw notFound();
    return { ...item, version };
  }
  throw notFound();
}
