import { DomainError } from "./errors";
import type { WatchVideo } from "@/contracts/watch";
const key = Symbol.for("opc.video-previews.v1");
const globals = globalThis as typeof globalThis & { [key]?: Map<string, { item: WatchVideo; expires: number }> };
const previews = globals[key] ??= new Map();
// A preview is granted only from a validated upstream recommendation. No content
// or subscription is inserted, and every subsequent request remains owner bound.
export function grantVideoPreview(ownerId: string, item: WatchVideo) {
  if (!/^BV[0-9A-Za-z]{10}$/.test(item.externalId) || item.platform !== "bilibili") throw new DomainError("VIDEO_INVALID", "推荐视频标识无效。");
  const id = "preview-" + item.externalId;
  for (const [key, value] of previews) if (value.expires < Date.now()) previews.delete(key);
  if (previews.size >= 512) previews.delete(previews.keys().next().value!);
  const preview = { ...item, id };
  previews.set(ownerId + ":" + id, { item: preview, expires: Date.now() + 4 * 3600000 });
  return preview;
}
export function videoPreview(ownerId: string, id: string) {
  const preview = previews.get(ownerId + ":" + id);
  if (!preview || preview.expires < Date.now()) throw new DomainError("NOT_FOUND", "视频预览已过期，请重新打开相关推荐。", 404);
  return preview.item;
}
