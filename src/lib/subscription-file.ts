import { maxTransferEntries, portableSubscriptionDocument, type TransferFormat } from "@/contracts/subscription-transfer";
import { MAX_REQUEST_BYTES } from "@/contracts/request-limits";

function readOpml(text: string): unknown[] {
  if (/<!\s*(?:doctype|entity)\b/i.test(text)) {
    throw new Error("OPML 文件包含不支持的 XML 声明。");
  }
  const document = new DOMParser().parseFromString(text, "application/xml");
  const root = document.documentElement;
  const bodies = Array.from(root.children).filter(child => child.localName.toLowerCase() === "body");
  if (root.localName.toLowerCase() !== "opml" || bodies.length !== 1 || document.getElementsByTagName("parsererror").length) {
    throw new Error("文件不是有效的 OPML。");
  }

  const entries: unknown[] = [];
  function readOutlines(parent: Element, folders: string[], depth: number) {
    if (depth > 64) throw new Error("OPML 分组嵌套过深。");
    for (const outline of Array.from(parent.children)) {
      if (outline.localName.toLowerCase() !== "outline") continue;
      const attributes = Object.fromEntries(Array.from(outline.attributes, attribute => [attribute.name.toLowerCase(), attribute.value]));
      const label = attributes.text?.trim() || attributes.title?.trim();
      const isFeed = Object.hasOwn(attributes, "xmlurl");
      if (isFeed) {
        entries.push({
          type: "rss",
          url: attributes.xmlurl,
          name: label,
          folder: folders.join(" / "),
          intervalMin: attributes.opcinterval === undefined ? undefined : Number(attributes.opcinterval),
          historyDays: attributes.opchistory === undefined ? undefined : Number(attributes.opchistory),
          status: attributes.opcstatus,
        });
        if (entries.length > maxTransferEntries) throw new Error(`一次最多导入 ${maxTransferEntries} 条订阅。`);
      }
      readOutlines(outline, isFeed || !label ? folders : [...folders, label], depth + 1);
    }
  }
  readOutlines(bodies[0], [], 0);
  return entries;
}

export async function readSubscriptionFile(file: File) {
  if (file.size > MAX_REQUEST_BYTES) throw new Error("订阅文件超过当前导入大小上限。");
  const text = (await file.text()).replace(/^\uFEFF/, "").trim();
  const format: TransferFormat = text.startsWith("<") ? "opml" : "json";
  let entries: unknown[];
  if (format === "opml") {
    entries = readOpml(text);
  } else {
    let value: unknown;
    try { value = JSON.parse(text); }
    catch { throw new Error("请选择 OPML 或 OPC 导出的 JSON 订阅文件。"); }
    const result = portableSubscriptionDocument.safeParse(value);
    if (!result.success) throw new Error(`请选择有效的 OPC JSON 文件，每次最多导入 ${maxTransferEntries} 条。`);
    entries = result.data.subscriptions;
  }
  if (new TextEncoder().encode(JSON.stringify({ format, mode: "preview", entries })).byteLength > MAX_REQUEST_BYTES) {
    throw new Error("订阅文件超过当前导入大小上限。");
  }
  return { format, entries };
}
