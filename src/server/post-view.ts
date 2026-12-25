import { xPost, type XPostView } from "@/contracts/x";

export function postView(item: {
  id: string;
  platform: string;
  metrics: unknown;
  state: { saved: boolean; later: boolean; readState: string } | null;
  sources: { sourceId: string }[];
}): XPostView | null {
  if (item.platform !== "x" && item.platform !== "weibo") return null;
  const stored = item.metrics as { x?: unknown; post?: unknown } | null;
  const parsed = xPost.safeParse(stored?.x || stored?.post);
  if (!parsed.success) return null;
  const post = parsed.data;
  if (item.platform === "weibo") {
    const avatarPath = "/api/posts/avatar?itemId=" + encodeURIComponent(item.id);
    if (post.avatarUrl) post.avatarUrl = avatarPath;
    if (post.quote?.avatarUrl) post.quote.avatarUrl = avatarPath + "&quoted=1";
  }
  return {
    ...post,
    id: item.id,
    platform: item.platform,
    sourceIds: item.sources.map(link => link.sourceId),
    saved: item.state?.saved ?? false,
    later: item.state?.later ?? false,
    read: item.state?.readState === "read",
  };
}
