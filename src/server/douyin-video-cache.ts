import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { douyinDirectory } from "./douyin-session";
import { parseDouyinPlayback } from "./playback-sources";
export async function rememberDouyinVideos(ownerId: string, rows: unknown[]) {
  const directory = join(douyinDirectory(ownerId), "playback");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await Promise.allSettled(rows.slice(0, 100).map(async row => {
    const parsed = z.object({ aweme_id: z.string().regex(/^\d{10,30}$/), video: z.unknown() }).safeParse(row);
    if (!parsed.success) return;
    const raw = { status_code: 0, aweme_detail: parsed.data };
    try { parseDouyinPlayback(raw, parsed.data.aweme_id, "best"); } catch { return; }
    await writeFile(join(directory, parsed.data.aweme_id + ".json"), JSON.stringify({ expiresAt: Date.now() + 300000, raw }), { mode: 0o600 });
  }));
}
export async function cachedDouyinVideo(ownerId: string, id: string) {
  if (!/^\d{10,30}$/.test(id)) return null;
  try { const value = JSON.parse(await readFile(/* turbopackIgnore: true */ join(douyinDirectory(ownerId), "playback", id + ".json"), "utf8")); return typeof value.expiresAt === "number" && value.expiresAt > Date.now() ? value.raw as unknown : null; } catch { return null; }
}
