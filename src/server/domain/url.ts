import { DomainError } from "../errors";
const tracking = /^(utm_.+|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;
export function canonicalUrl(input: string) {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new DomainError("URL_REJECTED", "仅支持不含认证信息的 HTTP/HTTPS 链接。");
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (tracking.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.toString();
}

