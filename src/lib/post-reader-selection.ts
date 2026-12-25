export type PostReaderSelection = { sourceId: string; folder: string; platform: string };
export function readPostSelection(params: Pick<URLSearchParams, "get">): PostReaderSelection {
  const platform = params.get("platform") || "all";
  return { sourceId: (params.get("source") || "").slice(0, 128), folder: (params.get("folder") || "").slice(0, 80), platform: ["x", "weibo"].includes(platform) ? platform : "all" };
}
export function postSelectionHref(search: string, selection: PostReaderSelection) {
  const params = new URLSearchParams(search);
  params.set("view", "posts");
  for (const key of ["source", "folder", "platform"]) params.delete(key);
  if (["x", "weibo"].includes(selection.platform)) params.set("platform", selection.platform);
  if (selection.sourceId) params.set("source", selection.sourceId);
  if (selection.folder) params.set("folder", selection.folder);
  return "/feed?" + params.toString();
}
