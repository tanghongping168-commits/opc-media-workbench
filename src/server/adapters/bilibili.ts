import { createHash } from "node:crypto";
import { z } from "zod";
import { safeFetch } from "../extraction/safe-fetch";
import { DomainError } from "../errors";
import type { NormalizedItem } from "@/contracts/sources";

// Request signing adapted from MIT Janson20/BiliCommentBot. See third-party/bilibili/NOTICE.md.
const clientKey = "dfca71928277209b",
  clientSalt = "b5475a8825547a4fc26c7d518eaaa02e";
export function parseBilibiliUid(value: string) {
  if (/^[1-9]\d{0,15}$/.test(value.trim())) return value.trim();
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new DomainError(
      "BILIBILI_URL_INVALID",
      "请粘贴 B站 UP 主主页链接，例如 https://space.bilibili.com/385670211。",
    );
  }
  const match = url.pathname.match(
    /^\/([1-9]\d{0,15})(?:\/(?:video|upload(?:\/video)?))?\/?$/,
  );
  if (
    url.protocol !== "https:" ||
    url.hostname !== "space.bilibili.com" ||
    url.port ||
    url.username ||
    url.password ||
    !match
  )
    throw new DomainError(
      "BILIBILI_URL_INVALID",
      "需要 space.bilibili.com 开头的 UP 主主页链接，或纯数字 UID。",
    );
  return match[1];
}
export function signedAppQuery(
  params: Record<string, string>,
  now = Math.floor(Date.now() / 1000),
) {
  const values = { ...params, appkey: clientKey, ts: String(now) };
  const query = Object.keys(values)
    .sort()
    .map(
      (key) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(values[key as keyof typeof values])}`,
    )
    .join("&");
  return (
    query +
    "&sign=" +
    createHash("md5")
      .update(query + clientSalt)
      .digest("hex")
  );
}
export function biliImage(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value.startsWith("//") ? "https:" + value : value);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      !(url.hostname === "hdslb.com" || url.hostname.endsWith(".hdslb.com")) ||
      url.username ||
      url.password ||
      url.port
    )
      return null;
    url.protocol = "https:";
    return url.toString();
  } catch {
    return null;
  }
}
async function request(url: string, signal?: AbortSignal) {
  let raw;
  try {
    const result = await safeFetch(url, {
      signal,
      redirects: 0,
      maxBytes: 3_000_000,
      timeoutMs: 20_000,
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 BiliDroid/8.59.0 (android; android)",
        Referer: "https://www.bilibili.com/",
      },
    });
    if (new URL(result.finalUrl).hostname !== new URL(url).hostname)
      throw new DomainError(
        "BILIBILI_UNAVAILABLE",
        "B站接口发生了异常跳转，请稍后再试。",
        502,
      );
    raw = JSON.parse(result.text);
  } catch (error) {
    if (error instanceof DomainError && /HTTP (412|403)/.test(error.message))
      throw new DomainError(
        "BILIBILI_BLOCKED",
        "B站暂时拒绝了视频列表请求。已导入的视频会保留，请稍后重试。",
        502,
      );
    if (error instanceof DomainError) throw error;
    throw new DomainError(
      "BILIBILI_RESPONSE_INVALID",
      "B站返回的内容无法识别，请稍后重试。",
      502,
    );
  }
  const envelope = z
    .object({ code: z.number(), data: z.unknown().optional() })
    .safeParse(raw);
  if (!envelope.success)
    throw new DomainError(
      "BILIBILI_RESPONSE_INVALID",
      "B站接口响应格式已变化。",
      502,
    );
  if (envelope.data.code !== 0) {
    const code = envelope.data.code;
    if ([-352, -412, -509, -799].includes(code))
      throw new DomainError(
        "BILIBILI_BLOCKED",
        "B站风控暂时限制了同步（" +
          code +
          "）。已导入的视频会保留，请稍后重试。",
        502,
      );
    if ([-101, -111].includes(code))
      throw new DomainError(
        "BILIBILI_LOGIN_REQUIRED",
        "B站要求登录后读取，当前公开接口无法完成同步。",
        502,
      );
    if ([-404, 62002].includes(code))
      throw new DomainError(
        "BILIBILI_NOT_FOUND",
        "没有找到这个 UP 主的公开主页。",
        404,
      );
    throw new DomainError(
      "BILIBILI_UNAVAILABLE",
      "B站暂时无法提供视频列表（" + code + "）。请稍后重试。",
      502,
    );
  }
  return envelope.data.data;
}
export async function readBilibiliProfile(uid: string, signal?: AbortSignal) {
  const data = await request(
    "https://api.bilibili.com/x/web-interface/card?mid=" +
      parseBilibiliUid(uid),
    signal,
  );
  const parsed = z
    .object({
      card: z.object({
        mid: z.union([z.string(), z.number()]),
        name: z.string().min(1),
        face: z.string().optional(),
      }),
      archive_count: z.number().int().nonnegative().optional(),
    })
    .safeParse(data);
  if (!parsed.success || String(parsed.data.card.mid) !== uid)
    throw new DomainError(
      "BILIBILI_PROFILE_INVALID",
      "无法识别此 UP 主资料。",
      502,
    );
  return {
    name: parsed.data.card.name.slice(0, 120),
    avatarUrl: biliImage(parsed.data.card.face),
    total: parsed.data.archive_count ?? null,
  };
}
const entry = z.object({
  goto: z.string(),
  param: z.string().regex(/^\d+$/),
  bvid: z.string().regex(/^BV[0-9A-Za-z]{10}$/),
  title: z.string().min(1),
  author: z.string().optional(),
  cover: z.string().optional(),
  description: z.string().optional(),
  duration: z.number().nonnegative().optional(),
  ctime: z.number().int().nonnegative(),
  play: z.union([z.number().nonnegative(), z.string()]).optional(),
});
export function parseBilibiliPage(
  data: unknown,
  afterAid: string | null = null,
) {
  const parsed = z
    .object({
      count: z.number().int().nonnegative(),
      item: z.array(z.unknown()).max(100),
      has_next: z.boolean(),
    })
    .safeParse(data);
  if (!parsed.success)
    throw new DomainError(
      "BILIBILI_RESPONSE_INVALID",
      "B站视频列表格式已变化，未标记为同步成功。",
      502,
    );
  const rows = parsed.data.item.map((row) => entry.safeParse(row));
  if (rows.some((row) => !row.success || row.data.goto !== "av"))
    throw new DomainError(
      "BILIBILI_RESPONSE_INVALID",
      "视频列表含无法识别的条目，已保留导入进度。",
      502,
    );
  const videos = rows.map((row) => {
    if (!row.success) throw new Error("Unreachable");
    return row.data;
  });
  const nextAid = videos.at(-1)?.param ?? null;
  if (parsed.data.has_next && (!nextAid || nextAid === afterAid))
    throw new DomainError(
      "BILIBILI_CURSOR_STALLED",
      "B站分页没有继续前进，已停止本次同步，避免重复请求。",
      502,
    );
  const items: NormalizedItem[] = videos.map((video) => ({
    platform: "bilibili",
    type: "video",
    externalId: video.bvid,
    title: video.title.slice(0, 500),
    originalUrl: "https://www.bilibili.com/video/" + video.bvid,
    description: video.description?.slice(0, 10000) ?? "",
    author: video.author?.slice(0, 120),
    coverUrl: biliImage(video.cover),
    publishedAt: new Date(video.ctime * 1000),
    metrics: {
      likes: null,
      comments: null,
      views: typeof video.play === "number" ? video.play : null,
      duration: video.duration ?? null,
    },
  }));
  return {
    items,
    total: parsed.data.count,
    hasNext: parsed.data.has_next,
    nextAid,
  };
}
export async function readBilibiliPage(
  uid: string,
  afterAid: string | null,
  signal?: AbortSignal,
) {
  const query = signedAppQuery({
    vmid: parseBilibiliUid(uid),
    ps: "20",
    order: "pubdate",
    sort: "desc",
    mobi_app: "android",
    platform: "android",
    build: "8590300",
    ...(afterAid ? { aid: afterAid } : {}),
  });
  return parseBilibiliPage(
    await request(
      "https://app.bilibili.com/x/v2/space/archive/cursor?" + query,
      signal,
    ),
    afterAid,
  );
}
