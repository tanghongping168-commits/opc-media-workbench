import { cn } from "@/lib/utils";
export function PlatformIcon({ platform, className }: { platform: string; className?: string }) {
  if (platform === "x" || platform === "weibo") return <span role="img" aria-label={platform === "x" ? "X" : "微博"} title={platform === "x" ? "X" : "微博"} className={cn("inline-flex size-3.5 shrink-0 items-center justify-center text-[11px] font-bold", platform === "weibo" && "text-orange-500", className)}>{platform === "x" ? "𝕏" : "微"}</span>;
  const bilibili = platform === "bilibili", youtube = platform === "youtube";
  return <span role="img" aria-label={bilibili ? "B站" : youtube ? "YouTube" : "抖音"} title={bilibili ? "B站" : youtube ? "YouTube" : "抖音"} className={cn("inline-block size-3.5 shrink-0", bilibili ? "text-[#fb7299]" : youtube ? "text-red-500" : "text-foreground", className)}>
    <span aria-hidden="true" className="block size-full bg-current" style={{ mask: `url(/platforms/${bilibili ? "bilibili" : youtube ? "youtube" : "tiktok"}.svg) center / contain no-repeat`, WebkitMask: `url(/platforms/${bilibili ? "bilibili" : youtube ? "youtube" : "tiktok"}.svg) center / contain no-repeat` }} />
  </span>;
}
