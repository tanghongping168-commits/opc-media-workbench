export const FOLDER_EXPANSION_TTL = 30 * 60 * 1000;
export const FOLDER_EXPANSION_KEY = "opc:video-folder-expansion";

type ExpansionRecords = Record<string, number>;

// Keep only valid, unexpired manual openings. A render/read never renews them.
export function readFolderExpansions(raw: string | null, now: number): ExpansionRecords {
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, expiry]) =>
      typeof expiry === "number" && Number.isSafeInteger(expiry) && expiry > now && expiry <= now + FOLDER_EXPANSION_TTL));
  } catch { return {}; }
}

export function changeFolderExpansion(raw: string | null, folder: string, expanded: boolean, now: number): string {
  const records = readFolderExpansions(raw, now);
  if (expanded) records[folder] = now + FOLDER_EXPANSION_TTL;
  else delete records[folder];
  return JSON.stringify(records);
}
