import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { timestamp, transcriptSegment } from "@/contracts/transcript";
import { db } from "./db";
import { DomainError } from "./errors";
import { activeContentWhere } from "./retention";
import { input, lockOwner, notFound } from "./services/common";
import { TRANSCRIPT_SCOPE } from "./transcripts";

const idInput = z.string().min(1).max(120);
const itemType = z.enum(["article", "video", "post"]);
const block = z.object({ id: idInput, text: z.string() });
const target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("keep"), itemId: idInput }),
  z.object({ kind: z.literal("excerpt"), itemId: idInput, versionId: idInput, topic: z.string().trim().min(1).max(80), quote: z.string().trim().min(1).max(20000), blockId: idInput.optional(), segmentIndex: z.number().int().min(0).max(49999).optional() }),
]);

function keptItems(ownerId: string): Prisma.ContentItemWhereInput {
  return { ownerId, deletedAt: null, libraryAt: { not: null } };
}

const itemDetails = { id: true, title: true, type: true, platform: true, originalUrl: true, libraryAt: true } as const;
const excerptDetails = {
  id: true, topic: true, quote: true, blockId: true, seconds: true,
  version: { select: { id: true, item: { select: itemDetails } } },
} as const;

export async function saveLibraryEntry(request: Request, ownerId: string) {
  const data = await input(request, target);
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const item = await tx.contentItem.findFirst({ where: { id: data.itemId, ownerId, ...activeContentWhere() }, select: { id: true, type: true, libraryAt: true } });
    if (!item) throw notFound();
    if (!item.libraryAt) await tx.contentItem.update({ where: { id: item.id }, data: { libraryAt: new Date(), expiredAt: null } });
    if (data.kind === "keep") return { id: item.id };

    const version = await tx.contentVersion.findFirst({ where: { id: data.versionId, ownerId, itemId: item.id }, select: { id: true, blocks: true, scope: true } });
    if (!version || !Array.isArray(version.blocks)) throw notFound();
    let sourceText: string | undefined;
    let blockId: string | undefined;
    let seconds: number | undefined;
    if (version.scope === TRANSCRIPT_SCOPE && item.type === "video" && data.segmentIndex !== undefined) {
      const parsed = transcriptSegment.safeParse(version.blocks[data.segmentIndex]);
      if (parsed.success) ({ text: sourceText, start: seconds } = parsed.data);
    } else if (version.scope === "full_text" && item.type === "article" && data.blockId) {
      const parsed = block.safeParse(version.blocks.find(value => value && typeof value === "object" && !Array.isArray(value) && value.id === data.blockId));
      if (parsed.success) ({ text: sourceText, id: blockId } = parsed.data);
    }
    if (!sourceText?.includes(data.quote)) throw new DomainError("EXCERPT_MISMATCH", "选中的文字与原文不一致，请重新选择。", 400);

    const fingerprint = createHash("sha256").update(JSON.stringify([version.id, blockId, data.segmentIndex, data.topic, data.quote])).digest("hex");
    return tx.libraryExcerpt.upsert({
      where: { ownerId_fingerprint: { ownerId, fingerprint } },
      create: { ownerId, versionId: version.id, fingerprint, topic: data.topic, quote: data.quote, blockId, seconds },
      update: {}, select: { id: true },
    });
  });
}

const markdownText = (text: string) => text.replace(/[\\`*_{}[\]()#+.!|~<>]/g, "\\$&");
function markdownSource(url: string) {
  try {
    const parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) return "";
    return `[原始链接](<${parsed.href.replaceAll("<", "%3C").replaceAll(">", "%3E")}>)\n\n`;
  } catch { return ""; }
}

async function* markdownExcerpts(where: Prisma.LibraryExcerptWhereInput) {
  yield "# 专题摘录\n\n";
  let after: string | undefined;
  for (;;) {
    const batch = await db.libraryExcerpt.findMany({ where: { ...where, ...(after ? { id: { gt: after } } : {}) }, select: excerptDetails, orderBy: { id: "asc" }, take: 50 });
    if (!batch.length) return;
    for (const row of batch) {
      const title = markdownText(row.version.item.title.replace(/\s+/g, " "));
      const topic = markdownText(row.topic.replace(/\s+/g, " "));
      const time = row.seconds == null ? "" : " · " + timestamp(row.seconds);
      yield `## ${topic} · ${title}${time}\n\n${markdownSource(row.version.item.originalUrl)}${row.quote.split(/\r?\n/).map(line => "> " + markdownText(line)).join("\n")}\n\n`;
    }
    after = batch.at(-1)!.id;
  }
}

function markdownResponse(body: string | ReadableStream<Uint8Array>, filename: string) {
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"` } });
}

export async function readLibrary(request: Request, ownerId: string) {
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.trim().slice(0, 120);
  const type = itemType.optional().parse(params.get("type") || undefined);
  const topic = z.string().max(80).parse(params.get("topic") || "");
  const page = z.coerce.number().int().min(1).max(100000).parse(params.get("page") || 1);
  const pageSize = 24;
  const term = { contains: query, mode: "insensitive" as const };
  const items = keptItems(ownerId);
  if (params.has("item")) {
    const id = idInput.parse(params.get("item"));
    const item = await db.contentItem.findFirst({ where: { ...items, id }, select: { ...itemDetails, description: true, versions: { where: { ownerId, scope: { in: ["full_text", TRANSCRIPT_SCOPE] } }, orderBy: { fetchedAt: "desc" }, take: 1, select: { text: true } } } });
    if (!item) throw notFound();
    const body = item.versions[0]?.text || item.description;
    return markdownResponse(`# ${markdownText(item.title.replace(/\s+/g, " "))}\n\n${markdownSource(item.originalUrl)}${body.split(/\r?\n/).map(markdownText).join("\n")}\n`, "opc-item.md");
  }
  if (params.get("view") === "excerpts") {
    const base: Prisma.LibraryExcerptWhereInput = { ownerId, version: { ownerId, item: items } };
    const where: Prisma.LibraryExcerptWhereInput = { ...base, ...(topic ? { topic } : {}), ...(query ? { OR: [{ quote: term }, { topic: term }, { version: { item: { title: term } } }] } : {}) };
    if (params.get("download") === "markdown") {
      const exporter = markdownExcerpts(where);
      const encoder = new TextEncoder();
      return markdownResponse(new ReadableStream<Uint8Array>({
        async pull(controller) {
          const chunk = await exporter.next();
          if (chunk.done) controller.close();
          else controller.enqueue(encoder.encode(chunk.value));
        },
        async cancel() { await exporter.return(undefined); },
      }), "opc-excerpts.md");
    }
    const [rows, total, topics] = await Promise.all([
      db.libraryExcerpt.findMany({ where, select: excerptDetails, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
      db.libraryExcerpt.count({ where }),
      db.libraryExcerpt.findMany({ where: base, select: { topic: true }, distinct: ["topic"], orderBy: { topic: "asc" } }),
    ]);
    return { excerpts: rows, pages: Math.ceil(total / pageSize), topics: topics.map(row => row.topic) };
  }
  const where: Prisma.ContentItemWhereInput = { ...items, ...(type ? { type } : {}), ...(query ? { OR: [{ title: term }, { description: term }, { author: term }, { versions: { some: { ownerId, text: term } } }] } : {}) };
  const [rows, total] = await Promise.all([
    db.contentItem.findMany({ where, select: { ...itemDetails, author: true, textStatus: true }, orderBy: [{ libraryAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
    db.contentItem.count({ where }),
  ]);
  return { items: rows, pages: Math.ceil(total / pageSize) };
}
