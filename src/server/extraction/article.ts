import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { createHash } from "node:crypto";
import { safeFetch } from "./safe-fetch";
import { DomainError } from "../errors";
export type TextBlock = { id: string; text: string };
export function normalizeText(text: string): { text: string; blocks: TextBlock[]; hash: string } {
  const blocks = text.normalize("NFC").replace(/\r\n?/g, "\n").split(/\n{2,}/).map(s => s.replace(/[ \t]+/g, " ").trim()).filter(Boolean).map((s, i) => ({ id: "p" + (i + 1), text: s }));
  const joined = blocks.map(b => b.text).join("\n\n");
  return { text: joined, blocks, hash: createHash("sha256").update(JSON.stringify(blocks)).digest("hex") };
}
export async function extractArticle(url: string, signal?: AbortSignal) {
  const result = await safeFetch(url, { signal });
  if (!/text\/html|text\/plain|application\/xhtml/.test(result.contentType)) throw new DomainError("CONTENT_UNSUPPORTED", "此链接不能提取为文章文本，请在原平台查看。");
  if (result.contentType.includes("text/plain")) return { ...normalizeText(result.text), title: "", finalUrl: result.finalUrl, author: null };
  const { document } = parseHTML(result.text);
  Object.defineProperty(document, "documentURI", { value: result.finalUrl });
  const article = new Readability(document as unknown as Document, { charThreshold: 100 }).parse();
  if (!article?.textContent || article.textContent.trim().length < 50) throw new DomainError("NO_READABLE_TEXT", "未能获取可阅读正文，可以粘贴有权处理的文稿。");
  const parsed = parseHTML(article.content || "");
  const selected = [...parsed.document.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,pre,blockquote")];
  const paragraphs = selected.filter(e => !e.querySelector("p,h1,h2,h3,h4,h5,h6,li,pre,blockquote")).map(e => e.textContent?.trim()).filter(Boolean);
  return { ...normalizeText(paragraphs.length ? paragraphs.join("\n\n") : article.textContent), title: article.title || "", finalUrl: result.finalUrl, author: article.byline };
}

