"use client";
import { useEffect, useRef, useState } from "react";
import type { VideoView } from "@/contracts/bilibili";

type Player = { destroy(): void; getIframe(): HTMLIFrameElement; seekTo(seconds: number, allowSeekAhead: boolean): void };
type YoutubeApi = { Player: new (element: HTMLElement, options: { videoId: string; width: string; height: string; playerVars: Record<string, string | number>; events: { onReady: () => void; onError: (event: { data: number }) => void; onStateChange: (event: { data: number }) => void } }) => Player };
declare global { interface Window { YT?: YoutubeApi; onYouTubeIframeAPIReady?: () => void } }
let pendingApi: Promise<YoutubeApi> | null = null;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!pendingApi) pendingApi = new Promise<YoutubeApi>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    const timer = window.setTimeout(() => { pendingApi = null; reject(new Error("YouTube 播放器连接超时，请检查网络后重试。")); }, 20000);
    window.onYouTubeIframeAPIReady = () => { previous?.(); clearTimeout(timer); if (window.YT?.Player) resolve(window.YT); };
    const script = document.createElement("script"); script.src = "https://www.youtube.com/iframe_api"; script.async = true;
    script.onerror = () => { clearTimeout(timer); pendingApi = null; script.remove(); reject(new Error("无法连接 YouTube 播放器，请检查网络。")); };
    document.head.appendChild(script);
  });
  return pendingApi;
}
export function YoutubePlayer({ item, onNext, seekRef }: { item: VideoView; onNext?: () => void; seekRef: React.MutableRefObject<((seconds: number) => void) | null> }) {
  const container = useRef<HTMLDivElement>(null), next = useRef(onNext);
  useEffect(() => { next.current = onNext; }, [onNext]);
  const [error, setError] = useState(""), [ready, setReady] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    let disposed = false, player: Player | undefined;
    const host = container.current;
    const timeout = window.setTimeout(() => { if (!disposed) setError("YouTube 视频连接超时，请重试或在原站打开。"); }, 30000);
    loadApi().then(api => {
      if (disposed || !host) return;
      const mount = document.createElement("div"); host.appendChild(mount);
      player = new api.Player(mount, { videoId: item.externalId, width: "100%", height: "100%", playerVars: { enablejsapi: 1, autoplay: 1, playsinline: 1, rel: 0, origin: window.location.origin }, events: {
        onReady: () => { clearTimeout(timeout); if (!disposed) { setReady(true); setError(""); } },
        onError: event => { if (!disposed) setError([101, 150].includes(event.data) ? "作者关闭了站外播放，请在 YouTube 打开观看。" : event.data === 100 ? "视频已删除或不可公开观看。" : "YouTube 播放暂不可用（" + event.data + "），请重试或在原站打开。"); },
        onStateChange: event => { if (!disposed && event.data === 0) next.current?.(); },
      } });
      player.getIframe().title = "YouTube 视频播放器：" + item.title;
      player.getIframe().referrerPolicy = "strict-origin-when-cross-origin";
      seekRef.current = seconds => player?.seekTo(seconds, true);
    }).catch(error => { if (!disposed) setError(error.message); });
    return () => { disposed = true; clearTimeout(timeout); seekRef.current = null; player?.destroy(); host?.replaceChildren(); };
  }, [retry, seekRef, item.externalId, item.title]);
  return <div data-youtube-player data-player-ready={ready} className="relative w-full bg-black text-white" style={{ aspectRatio: "16 / 9", minHeight: 200 }}>
    <div ref={container} className="absolute inset-0 h-full w-full [&_iframe]:h-full [&_iframe]:w-full [&_iframe]:border-0" />
    {!ready && !error && <p role="status" className="pointer-events-none absolute inset-x-0 top-14 text-center text-xs">正在连接 YouTube…</p>}
    {error && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/95 p-8 text-center text-sm"><p>{error}</p><div className="flex gap-3"><button className="rounded border px-4 py-2" onClick={() => { setError(""); setReady(false); setRetry(value => value + 1); }}>重试</button><a className="rounded bg-white px-4 py-2 text-black" href={item.originalUrl} target="_blank" rel="noreferrer">在 YouTube 打开</a></div></div>}
  </div>;
}
