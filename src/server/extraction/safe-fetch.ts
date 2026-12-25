import { lookup } from "node:dns/promises";
import * as http from "node:http";
import * as https from "node:https";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import ipaddr from "ipaddr.js";
import { DomainError } from "../errors";
export function isPublicIp(address: string) {
  try { return ipaddr.process(address).range() === "unicast"; } catch { return false; }
}
type FetchOptions = { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal; redirects?: number; method?: "GET" | "POST"; headers?: Record<string, string>; body?: string };
type FetchResult = { text: string; bytes: Buffer; finalUrl: string; contentType: string };
async function resolveHost(hostname: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<{ address: string; family: number }[]>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    lookup(hostname, { all: true }).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
// This deadline covers DNS, redirects, TLS and the complete response body together.
export async function safeFetch(input: string, options: FetchOptions = {}): Promise<FetchResult> {
  const deadline = AbortSignal.timeout(Math.min(300_000, Math.max(1000, options.timeoutMs ?? 20_000)));
  const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
  try { return await fetchUrl(input, { ...options, signal }); }
  catch (error) {
    if (options.signal?.aborted) throw new DomainError("JOB_CANCELLED", "请求已取消。", 409);
    if (deadline.aborted) throw new DomainError("TIMEOUT", "读取来源超时，请稍后重试。", 504);
    if (error instanceof DomainError) throw error;
    throw new DomainError("SOURCE_UNAVAILABLE", "无法连接来源，请检查地址或稍后重试。", 502);
  }
}
async function fetchUrl(input: string, options: FetchOptions & { signal: AbortSignal }): Promise<FetchResult> {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port))) throw new DomainError("URL_REJECTED", "此链接的协议、端口或认证方式不受支持。");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await resolveHost(hostname, options.signal);
  if (!addresses.length || addresses.some(a => !isPublicIp(a.address))) throw new DomainError("URL_REJECTED", "不能读取本机、内网或保留网络地址。");
  const chosen = addresses.find(address => address.family === 4) ?? addresses[0];
  options.signal.throwIfAborted();
  // Pin the validated IP; preserve Host and TLS SNI. A second DNS lookup cannot rebind the request.
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request({ protocol: url.protocol, hostname: chosen.address, family: chosen.family, port: url.port || (url.protocol === "https:" ? 443 : 80), servername: hostname, method: options.method ?? "GET", path: url.pathname + url.search, headers: { "User-Agent": "OPC-PersonalWorkbench/0.1 (+personal RSS reader)", Accept: "text/html, application/rss+xml, application/atom+xml, application/xml, text/plain;q=0.9", "Accept-Encoding": "gzip, deflate, br", ...options.headers, Host: url.host }, signal: options.signal }, res => {
      if (res.statusCode && [301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        if (options.method === "POST") { res.resume(); reject(new DomainError("PROVIDER_REDIRECT_REJECTED", "模型接口不能跳转，请填写最终 API 地址。")); return; }
        res.resume(); if ((options.redirects ?? 0) >= 4) { reject(new DomainError("TOO_MANY_REDIRECTS", "链接跳转次数过多。")); return; }
        let target: URL;
        try { target = new URL(res.headers.location, url); }
        catch { reject(new DomainError("URL_REJECTED", "来源跳转地址无效。")); return; }
        // A redirect must never forward platform cookies or tokens to another origin.
        const headers = Object.fromEntries(Object.entries(options.headers ?? {}).filter(([key]) =>
          target.origin === url.origin || !/^(authorization|proxy-authorization|cookie|x-xsrf-token|x-csrf-token)$/i.test(key),
        ));
        fetchUrl(target.toString(), { ...options, headers, redirects: (options.redirects ?? 0) + 1 }).then(resolve, reject); return;
      }
      if (res.statusCode === 429) { res.resume(); reject(new DomainError("RATE_LIMITED", "来源请求频率受限，请稍后再试。", 429)); return; }
      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) { res.resume(); reject(new DomainError("SOURCE_UNAVAILABLE", "来源返回 HTTP " + res.statusCode, 502)); return; }
      const encoding = res.headers["content-encoding"]?.trim().toLowerCase();
      const decoder = encoding === "gzip" ? createGunzip() : encoding === "deflate" ? createInflate() : encoding === "br" ? createBrotliDecompress() : null;
      if (encoding && encoding !== "identity" && !decoder) { res.resume(); reject(new DomainError("ENCODING_UNSUPPORTED", "来源响应使用了不支持的压缩格式。")); return; }
      const stream = decoder ? res.pipe(decoder) : res;
      const chunks: Buffer[] = []; let size = 0;
      // Bound decompressed bytes too, so compressed content cannot exceed the processing budget.
      stream.on("data", (chunk: Buffer) => { size += chunk.length; if (size > (options.maxBytes ?? 4_000_000)) { const error = new DomainError("CONTENT_TOO_LARGE", "来源内容超过处理上限。"); stream.destroy(error); req.destroy(error); reject(error); } else chunks.push(chunk); });
      stream.on("end", () => { const bytes = Buffer.concat(chunks); resolve({ text: bytes.toString("utf8"), bytes, finalUrl: url.toString(), contentType: String(res.headers["content-type"] ?? "") }); });
      stream.on("error", reject);
      res.on("error", error => { decoder?.destroy(); reject(error); });
      res.on("aborted", () => { decoder?.destroy(); reject(new DomainError("SOURCE_UNAVAILABLE", "来源连接中断，请稍后重试。", 502)); });
    });
    req.on("error", reject); req.end(options.body);
  });
}

