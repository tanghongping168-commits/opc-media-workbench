import { createHash } from "node:crypto";
import { z } from "zod";
import { safeFetch } from "./extraction/safe-fetch";
import { DomainError } from "./errors";
// Public WBI request-signing protocol, independently implemented from its
// documented permutation and MD5 formula. It does not grant account permissions.
const order = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13];
let key: { value: string; until: number } | undefined;
let pending: Promise<string> | undefined;
async function publicKey() {
  if (key && key.until > Date.now()) return key.value;
  if (pending) return pending;
  pending = (async () => {
    const response = await safeFetch("https://api.bilibili.com/x/web-interface/nav", { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://www.bilibili.com/" }, timeoutMs: 10000, maxBytes: 100000 });
    const raw = z.object({ data: z.object({ wbi_img: z.object({ img_url: z.url(), sub_url: z.url() }) }) }).parse(JSON.parse(response.text));
    const original = [raw.data.wbi_img.img_url, raw.data.wbi_img.sub_url].map(value => new URL(value).pathname.split("/").at(-1)!.split(".")[0]).join("");
    if (!/^[0-9a-f]{64}$/i.test(original)) throw new DomainError("BILIBILI_UNAVAILABLE", "B站未返回有效的公开接口签名参数。", 502);
    const value = order.map(i => original[i]).join("");
    key = { value, until: Date.now() + 3600000 }; return value;
  })().finally(() => { pending = undefined; });
  return pending;
}
export async function publicWbiQuery(params: Record<string, string>) {
  const mixin = await publicKey(), values = { ...params, wts: String(Math.floor(Date.now() / 1000)) };
  const query = Object.keys(values).sort().map(k => encodeURIComponent(k) + "=" + encodeURIComponent(values[k as keyof typeof values].replace(/[!'()*]/g, ""))).join("&");
  return query + "&w_rid=" + createHash("md5").update(query + mixin).digest("hex");
}
