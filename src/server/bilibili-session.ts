import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { platformDirectory } from "./douyin-session";
export async function bilibiliSession(ownerId: string) {
  try {
    const raw = JSON.parse(await readFile(/* turbopackIgnore: true */ join(platformDirectory(ownerId, "bilibili"), "state.json"), "utf8"));
    const cookies = (raw.cookies || []).filter((cookie: { name: string; value: string; domain: string; expires: number }) => ["SESSDATA", "bili_jct", "DedeUserID"].includes(cookie.name) && /(^|\.)bilibili\.com$/.test(cookie.domain) && (cookie.expires === -1 || cookie.expires > Date.now() / 1000) && /^[^\s;\r\n]+$/.test(cookie.value));
    const session = cookies.find((cookie: { name: string }) => cookie.name === "SESSDATA");
    return { cookie: cookies.map((cookie: { name: string; value: string }) => cookie.name + "=" + cookie.value).join("; "), version: session ? createHash("sha256").update(session.value).digest("hex").slice(0, 16) : "guest" };
  } catch { return { cookie: "", version: "guest" }; }
}
