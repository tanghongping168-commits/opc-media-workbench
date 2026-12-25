export function contentHref(id: string, location?: {
  version?: string;
  paragraph?: string;
  seconds?: number;
}) {
  const params = new URLSearchParams();
  if (location?.version) params.set("version", location.version);
  if (location?.paragraph) params.set("paragraph", location.paragraph);
  if (location?.seconds !== undefined && Number.isFinite(location.seconds) && location.seconds >= 0) {
    params.set("t", String(location.seconds));
  }
  return "/items/" + encodeURIComponent(id) + (params.size ? "?" + params.toString() : "");
}
