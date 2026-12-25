import { biliImage } from "./adapters/bilibili";
import type { CommentPage, Danmaku, WatchComment, WatchVideo } from "@/contracts/watch";
import { z } from "zod";

// Public BV identifier base58 encoding. BigInt avoids truncating newer AV IDs.
export function videoAid(bvid: string) {
  if (!/^BV1[0-9A-Za-z]{9}$/.test(bvid)) throw new Error("Invalid BV ID");
  const digits = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";
  const chars = [...bvid.slice(3)];
  [chars[0], chars[6]] = [chars[6], chars[0]];
  [chars[1], chars[4]] = [chars[4], chars[1]];
  let n = 0n;
  for (const ch of chars) { const v = digits.indexOf(ch); if (v < 0) throw new Error("Invalid BV digit"); n = n * 58n + BigInt(v); }
  return String((n & 2251799813685247n) ^ 23442827791579n);
}
const record = z.object({ bvid: z.string().regex(/^BV[0-9A-Za-z]{10}$/), title: z.string(), desc: z.string().optional(), pic: z.string().optional(), pubdate: z.number().optional(), duration: z.number().optional(), owner: z.object({ name: z.string(), face: z.string().optional() }), stat: z.object({ view: z.number().optional(), like: z.number().optional(), reply: z.number().optional(), danmaku: z.number().optional() }).optional() });
export function parseRelated(raw: unknown): WatchVideo[] {
  return z.array(z.unknown()).max(100).parse(raw).flatMap(row => {
    const result = record.safeParse(row); if (!result.success) return [];
    const v = result.data;
    return [{ id: "preview-" + v.bvid, platform: "bilibili", externalId: v.bvid, title: v.title.slice(0, 500), description: (v.desc || "").slice(0, 20000), originalUrl: "https://www.bilibili.com/video/" + v.bvid, author: v.owner.name, avatarUrl: biliImage(v.owner.face), coverUrl: biliImage(v.pic), publishedAt: v.pubdate ? new Date(v.pubdate * 1000).toISOString() : null, metrics: { views: v.stat?.view, likes: v.stat?.like, duration: v.duration }, replies: v.stat?.reply, danmaku: v.stat?.danmaku, state: null, sources: [] }];
  });
}
type RawComment = { rpid_str?: string; rpid?: number; ctime: number; like: number; member: { uname: string; avatar?: string }; content: { message: string }; rcount?: number; replies?: unknown[] | null };
function commentText(value: string) {
  const names: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (original, entity: string) => {
    if (entity[0] !== "#") return names[entity.toLowerCase()] || original;
    const n = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : original;
  });
}
const commentSchema = z.object({ rpid_str: z.string().optional(), rpid: z.number().optional(), ctime: z.number(), like: z.number().default(0), member: z.object({ uname: z.string(), avatar: z.string().optional() }), content: z.object({ message: z.string() }), rcount: z.number().optional(), replies: z.array(z.unknown()).nullable().optional() });
function comment(raw: unknown, child = false): WatchComment[] {
  const p = commentSchema.safeParse(raw); if (!p.success) return [];
  const c: RawComment = p.data; const id = c.rpid_str || String(c.rpid || ""); if (!/^\d+$/.test(id)) return [];
  return [{ id, author: c.member.uname.slice(0, 120), avatar: biliImage(c.member.avatar), message: commentText(c.content.message.slice(0, 10000)), likes: c.like, at: c.ctime, childCount: c.rcount || 0, children: child ? [] : (c.replies || []).slice(0, 3).flatMap(row => comment(row, true)) }];
}
export function parseComments(raw: unknown, page: number): CommentPage {
  const d = z.object({ page: z.object({ count: z.number(), size: z.number(), num: z.number() }).optional(), cursor: z.object({ all_count: z.number(), next: z.number().int().nonnegative(), is_end: z.boolean(), pagination_reply: z.object({ next_offset: z.string().max(1024) }).optional() }).optional(), replies: z.array(z.unknown()).nullable().optional(), top: z.object({ upper: z.unknown().optional() }).nullable().optional() }).parse(raw);
  if (!d.page && !d.cursor) throw new Error("Missing comment cursor");
  const pinned = page === 1 && d.top?.upper ? comment(d.top.upper).map(c => ({ ...c, pinned: true })) : [];
  const items = [...pinned, ...(d.replies || []).flatMap(row => comment(row))];
  const unique = new Map<string, WatchComment>(); for (const item of items) if (!unique.has(item.id)) unique.set(item.id, item);
  const hasMore = (d.replies?.length || 0) > 0 && (d.cursor ? !d.cursor.is_end : page * d.page!.size < d.page!.count);
  return { items: [...unique.values()], total: d.cursor?.all_count ?? d.page!.count, page, hasMore, nextCursor: hasMore && d.cursor ? d.cursor.pagination_reply?.next_offset || String(d.cursor.next) : null };
}
// Decode only the public DmSegMobileReply/DanmakuElem fields we render. Ignore
// unknown protobuf fields, bound every length and never evaluate advanced modes.
export function parseDanmaku(bytes: Uint8Array): Danmaku[] {
  function fields(data: Uint8Array) {
    let pos = 0; const rows: { tag: number; n?: number; data?: Uint8Array }[] = [];
    function integer() { let n = 0, shift = 0; for (let i = 0; i < 10; i++) { if (pos >= data.length) throw new Error("Truncated protobuf"); const b = data[pos++]; if (shift < 49) n += (b & 127) * 2 ** shift; if (!(b & 128)) return n; shift += 7; } throw new Error("Invalid varint"); }
    while (pos < data.length) {
      const key = integer(), tag = Math.floor(key / 8), wire = key % 8;
      if (!tag) throw new Error("Invalid field");
      if (wire === 0) rows.push({ tag, n: integer() });
      else if (wire === 2) { const size = integer(); if (size > data.length - pos) throw new Error("Truncated protobuf"); rows.push({ tag, data: data.subarray(pos, pos + size) }); pos += size; }
      else if (wire === 1 || wire === 5) { pos += wire === 1 ? 8 : 4; if (pos > data.length) throw new Error("Truncated protobuf"); }
      else throw new Error("Unsupported wire type");
    }
    return rows;
  }
  const text = new TextDecoder(), output: Danmaku[] = [];
  for (const row of fields(bytes)) {
    if (row.tag !== 1 || !row.data || output.length >= 4000) continue;
    const f = fields(row.data), n = (tag: number, fallback = 0) => f.find(v => v.tag === tag)?.n ?? fallback;
    const message = f.find(v => v.tag === 7)?.data, id = f.find(v => v.tag === 12)?.data;
    if (!message || ![1, 2, 3, 4, 5, 6].includes(n(3, 1))) continue;
    output.push({ id: id ? text.decode(id) : String(output.length), time: n(2) / 1000, mode: n(3, 1), color: n(5, 0xffffff) & 0xffffff, text: text.decode(message).replace(/[\u0000-\u001f]/g, "").slice(0, 160) });
  }
  return output.sort((a, b) => a.time - b.time);
}
