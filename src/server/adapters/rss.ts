import Parser from "rss-parser";
import { safeFetch } from "../extraction/safe-fetch";
import { canonicalUrl } from "../domain/url";
import { DomainError } from "../errors";
import { parseHTML } from "linkedom";
import type { NormalizedItem } from "@/contracts/sources";
const parser = new Parser({ timeout: 20000 });
const clean = (s: string) => { const { document } = parseHTML("<article>" + s + "</article>"); document.querySelectorAll("script,style,iframe").forEach(node => node.remove()); return (document.querySelector("article")?.textContent ?? "").replace(/\s+/g, " ").trim().normalize("NFC"); };
export async function readFeed(url: string, signal?: AbortSignal) {
  const response = await safeFetch(url, { maxBytes: 2_000_000, signal });
  if (/<!DOCTYPE|<!ENTITY/i.test(response.text)) throw new DomainError("PARSE_FAILED", "Feed 包含不受支持的 XML 实体。");
  let feed;
  try { feed = await parser.parseString(response.text); } catch { throw new DomainError("PARSE_FAILED", "无法解析为有效的 RSS 或 Atom 订阅。"); }
  const items: NormalizedItem[] = [];
  for (const raw of feed.items.slice(0, 200)) {
    if (!raw.link) continue;
    let originalUrl: string;
    try { originalUrl = canonicalUrl(new URL(raw.link, response.finalUrl).toString()); } catch { continue; }
    const timestamp = raw.isoDate ?? raw.pubDate;
    const date = timestamp ? new Date(timestamp) : null;
    items.push({ originalUrl, title: clean(raw.title || "无标题内容").slice(0, 500), description: clean(raw.contentSnippet || raw.content || raw.summary || "").slice(0, 3000), author: raw.creator, externalId: raw.guid, publishedAt: date && Number.isFinite(date.getTime()) ? date : null, platform: new URL(originalUrl).hostname, metrics: { likes: null, views: null, comments: null } });
  }
  return { title: feed.title ?? new URL(url).hostname, items, finalUrl: response.finalUrl };
}

