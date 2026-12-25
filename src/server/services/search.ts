import type { ContentSearchHit, SearchSnippet } from "@/contracts/search";
import { timestamp, transcriptSegment } from "@/contracts/transcript";
import { contentHref } from "@/lib/content-navigation";
import { db } from "../db";
import { activeContentWhere } from "../retention";
import { TRANSCRIPT_SCOPE } from "../transcripts";

function snippet(text: string, pattern: RegExp): SearchSnippet | undefined {
  const match = pattern.exec(text);
  if (!match) return;
  const end = match.index + match[0].length;
  const left = Math.max(0, match.index - 40);
  const right = Math.min(text.length, end + 65);
  return {
    before: (left ? "…" : "") + text.slice(left, match.index),
    text: match[0],
    after: text.slice(end, right) + (right < text.length ? "…" : ""),
  };
}

const platforms: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  youtube: "YouTube",
  x: "X",
  weibo: "微博",
  rss: "RSS",
};

export async function searchContent(ownerId: string, query: string): Promise<ContentSearchHit[]> {
  const contains = { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "iu");
  const versions = { ownerId, scope: { in: ["full_text", TRANSCRIPT_SCOPE] }, text: contains };
  const rows = await db.contentItem.findMany({
    where: {
      ownerId,
      AND: [activeContentWhere()],
      OR: [
        { title: contains },
        { author: contains },
        { description: contains },
        { sources: { some: { source: { ownerId, name: contains } } } },
        { versions: { some: versions } },
      ],
    },
    select: {
      id: true,
      title: true,
      author: true,
      description: true,
      platform: true,
      type: true,
      sources: {
        where: { source: { ownerId, name: contains } },
        select: { source: { select: { name: true } } },
        take: 1,
      },
      versions: {
        where: versions,
        orderBy: [{ fetchedAt: "desc" }, { id: "desc" }],
        select: { id: true, scope: true, blocks: true },
        take: 1,
      },
    },
    orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    take: 40,
  });

  return rows.map(row => {
    const platform = Object.hasOwn(platforms, row.platform) ? platforms[row.platform] : "";
    const kind = row.type === "post" ? "贴文" : row.type === "video" ? "视频" : "文章";
    const platformLabel = [platform, kind].filter(Boolean).join(" ");
    const result: ContentSearchHit = {
      id: row.id,
      title: row.title,
      href: contentHref(row.id),
      preview: row.author || row.sources[0]?.source.name || "",
      platformLabel,
    };
    const version = row.versions[0];
    if (Array.isArray(version?.blocks)) {
      for (const block of version.blocks) {
        if (block === null || typeof block !== "object" || Array.isArray(block) || typeof block.text !== "string") continue;
        const match = snippet(block.text, pattern);
        if (!match) continue;
        if (row.type === "video" && (row.platform === "bilibili" || row.platform === "douyin") && version.scope === TRANSCRIPT_SCOPE) {
          const segment = transcriptSegment.safeParse(block);
          if (!segment.success) continue;
          const seconds = segment.data.start;
          return { ...result, href: contentHref(row.id, { version: version.id, seconds }), preview: "逐字稿 " + timestamp(seconds), match };
        }
        if (row.type === "article" && version.scope === "full_text" && typeof block.id === "string") {
          return { ...result, href: contentHref(row.id, { version: version.id, paragraph: block.id }), preview: "正文", match };
        }
      }
    }
    return {
      ...result,
      match: snippet(row.description, pattern) ?? snippet(row.author || "", pattern)
        ?? snippet(row.sources[0]?.source.name || "", pattern) ?? snippet(row.title, pattern),
    };
  });
}
