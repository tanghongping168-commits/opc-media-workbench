"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Expand, LoaderCircle, Minimize, Pause, PictureInPicture2, Play, RotateCcw, Volume2, VolumeX, MessageSquareText, SkipForward } from "lucide-react";
import { VideoDanmaku } from "./video-danmaku";
import type { Playback } from "@/contracts/playback";
import type { VideoView } from "@/contracts/bilibili";
import type { MediaPlayerClass } from "dashjs";
import { toast } from "sonner";

const cached = new Map<string, Playback>();
const pending = new Map<string, Promise<Playback>>();
async function loadPlayback(id: string, quality = "best", fresh = false) {
  const key = id + ":" + quality, hit = cached.get(key);
  if (!fresh && hit && hit.expiresAt > Date.now() + 30000) return hit;
  if (!fresh && pending.has(key)) return pending.get(key)!;
  const request = fetch("/api/videos/" + id + "/playback?quality=" + quality + (fresh ? "&fresh=1" : ""), { cache: "no-store" }).then(async response => {
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || "无法获取播放地址，请重试。");
    if (cached.size >= 36) cached.delete(cached.keys().next().value!);
    cached.set(key, result);
    return result as Playback;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
// Warm metadata only. Video bytes are requested when the player opens.
export function prefetchPlayback(id: string) { void loadPlayback(id).catch(() => {}); }
function clock(value: number) {
  if (!Number.isFinite(value)) return "0:00";
  const seconds = Math.max(0, Math.floor(value));
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") + String(Math.floor(seconds / 60) % 60).padStart(seconds >= 3600 ? 2 : 1, "0") + ":" + String(seconds % 60).padStart(2, "0");
}
export function NativeVideoPlayer({ item, onDimensions, onNext, videoElementRef, initialTime = 0 }: { item: VideoView; onDimensions: (width: number, height: number) => void; onNext?: () => void; videoElementRef?: RefObject<HTMLVideoElement | null>; initialTime?: number }) {
  const video = useRef<HTMLVideoElement>(null), container = useRef<HTMLDivElement>(null);
  const attachVideo = useCallback((node: HTMLVideoElement | null) => { video.current = node; if (videoElementRef) videoElementRef.current = node; }, [videoElementRef]);
  const dash = useRef<MediaPlayerClass | null>(null), wasConnected = useRef<boolean | null>(null);
  const restore = useRef({ time: initialTime, playing: true }), failures = useRef(0), firstFrame = useRef(0), started = useRef(0);
  const playbackData = useRef<Playback | null>(null), recovering = useRef(false), intentToPlay = useRef(true);
  const progress = useRef({ time: 0, frames: 0, at: 0, stableSince: 0 });
  const diagnostics = useRef({ stalls: 0, stallMs: 0, waitingAt: 0, recoveries: 0 });
  const [data, setData] = useState<Playback | null>(null), [quality, setQuality] = useState("best"), [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true), [buffering, setBuffering] = useState(false), [error, setError] = useState("");
  const [playing, setPlaying] = useState(false), [time, setTime] = useState(0), [duration, setDuration] = useState(0), [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1), [muted, setMuted] = useState(false), [speed, setSpeed] = useState(1), [fullscreen, setFullscreen] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [controls, setControls] = useState(true), hideControls = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [danmaku, setDanmaku] = useState(() => typeof window === "undefined" || localStorage.getItem("opc:danmaku") !== "off");
  function revealControls() { setControls(true); if (hideControls.current) clearTimeout(hideControls.current); hideControls.current = setTimeout(() => setControls(false), 2600); }
  const [connected, setConnected] = useState(false), [connectionOpen, setConnectionOpen] = useState(false), [connecting, setConnecting] = useState(false);
  const ratio = size.width && size.height ? size.width / size.height : data?.width && data.height ? data.width / data.height : item.platform === "douyin" ? 9 / 16 : 16 / 9;
  const recover = useCallback((message: string) => {
    const node = video.current;
    if (!node || !playbackData.current || recovering.current) return;
    if (failures.current >= 2) { setError(message); setLoading(false); setBuffering(false); node.pause(); return; }
    restore.current = { time: Number.isFinite(node.currentTime) ? node.currentTime : restore.current.time, playing: intentToPlay.current };
    failures.current++; recovering.current = true; diagnostics.current.recoveries++;
    setLoading(true); setBuffering(false); setError(""); setRetry(value => value + 1);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const node = video.current;
    started.current = performance.now(); firstFrame.current = 0;
    void loadPlayback(item.id, quality, retry > 0).then(async result => {
      if (cancelled || !node) return;
      playbackData.current = result; setData(result); setDuration(result.duration);
      dash.current?.reset(); dash.current = null;
      if (result.type === "dash") {
        const { MediaPlayer } = await import("dashjs");
        if (cancelled) return;
        const engine = MediaPlayer().create(); dash.current = engine;
        engine.updateSettings({ debug: { logLevel: 0 }, streaming: { abr: { autoSwitchBitrate: { video: false } }, buffer: { fastSwitchEnabled: true, initialBufferLevel: 1.5, bufferTimeAtTopQuality: 30, bufferTimeAtTopQualityLongForm: 30, bufferToKeep: 12 } } });
        engine.on(MediaPlayer.events.STREAM_INITIALIZED, () => engine.setRepresentationForTypeById("video", "v" + result.quality, true));
        engine.on(MediaPlayer.events.ERROR, () => { if (!cancelled) recover("音视频片段暂时无法读取，请重新加载。"); });
        engine.initialize(node, result.src, false, restore.current.time);
      } else { node.src = result.src; node.load(); }
      recovering.current = false;
      progress.current = { time: node.currentTime, frames: 0, at: performance.now(), stableSince: performance.now() };
    }).catch(error => { if (!cancelled) { recovering.current = false; setError((error as Error).message); setLoading(false); setBuffering(false); } });
    return () => { cancelled = true; };
  }, [item.id, quality, retry, recover]);
  useEffect(() => {
    const timer = setInterval(() => {
      const node = video.current, now = performance.now(), previous = progress.current;
      if (node && container.current) {
        const ranges = node.buffered; let ahead = 0;
        for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= node.currentTime + .1 && ranges.end(i) >= node.currentTime) ahead = ranges.end(i) - node.currentTime;
        Object.assign(container.current.dataset, { playbackTime: String(node.currentTime.toFixed(2)), bufferedAhead: String(ahead.toFixed(2)), decodedFrames: String(node.getVideoPlaybackQuality?.().totalVideoFrames || 0), droppedFrames: String(node.getVideoPlaybackQuality?.().droppedVideoFrames || 0), videoSize: node.videoWidth + "x" + node.videoHeight, readyState: String(node.readyState), stalls: String(diagnostics.current.stalls), stallMs: String(Math.round(diagnostics.current.stallMs + (diagnostics.current.waitingAt ? now - diagnostics.current.waitingAt : 0))), recoveries: String(diagnostics.current.recoveries), playbackType: playbackData.current?.type || "mp4" });
      }
      if (!node || !playbackData.current || recovering.current || node.ended || !intentToPlay.current || document.hidden) {
        previous.at = now; previous.stableSince = now; return;
      }
      const frames = node.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
      const advancing = node.currentTime > previous.time + 0.05;
      // A moving audio clock alone does not prove that video frames are arriving.
      if (advancing && (!frames || frames > previous.frames)) {
        previous.at = now;
        if (now - previous.stableSince > 20000) failures.current = 0;
      } else previous.stableSince = now;
      previous.time = node.currentTime; previous.frames = frames;
      if (now - previous.at > 12000) {
        previous.at = now;
        recover("视频持续缓冲或画面中断，请重新加载后重试。");
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [recover]);
  useEffect(() => {
    const node = video.current;
    const changed = () => setFullscreen(document.fullscreenElement === container.current);
    document.addEventListener("fullscreenchange", changed);
    return () => { if (hideControls.current) clearTimeout(hideControls.current); document.removeEventListener("fullscreenchange", changed); dash.current?.reset(); if (node) { node.pause(); node.removeAttribute("src"); node.load(); } };
  }, []);
  useEffect(() => {
    if (item.platform !== "bilibili") return;
    let cancelled = false;
    const check = async () => {
      try {
        const response = await fetch("/api/bilibili/connection", { cache: "no-store" });
        if (!response.ok) return;
        const status = await response.json();
        if (cancelled) return;
        setConnected(status.connected); setConnectionOpen(status.open);
        if (wasConnected.current === false && status.connected) {
          cached.clear(); pending.clear();
          const node = video.current; if (node) restore.current = { time: node.currentTime, playing: !node.paused };
          setLoading(true); setError(""); setQuality("best"); setRetry(value => value + 1);
        }
        wasConnected.current = status.connected;
      } catch { /* Connection status does not prevent guest playback. */ }
    };
    void check();
    const timer = connectionOpen ? setInterval(check, 4000) : undefined;
    return () => { cancelled = true; clearInterval(timer); };
  }, [item.platform, connectionOpen]);
  function snapshot() { const node = video.current; if (node) restore.current = { time: node.currentTime, playing: node.error ? intentToPlay.current : !node.paused }; }
  function toggle() {
    const node = video.current;
    if (!node || error) return;
    intentToPlay.current = node.paused;
    if (node.paused) void node.play().catch(() => { intentToPlay.current = false; setError("播放未能开始，请重新加载后重试。"); }); else node.pause();
  }
  function reload() { snapshot(); failures.current = 0; setLoading(true); setError(""); setRetry(value => value + 1); }
  function finishedWaiting() { const state = diagnostics.current; if (state.waitingAt) { state.stallMs += performance.now() - state.waitingAt; state.waitingAt = 0; } }
  async function expand() {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await container.current?.requestFullscreen(); } catch { /* Fullscreen can be unavailable on mobile. */ }
  }
  function seek(value: number) { if (video.current && Number.isFinite(value)) { progress.current.at = performance.now(); video.current.currentTime = value; setTime(value); } }
  const iconButton = "grid size-10 shrink-0 place-items-center rounded-md text-white hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40";
  return (
    <div ref={container} data-native-player data-controls-visible={controls || !playing || loading || buffering} data-orientation={ratio < 1 ? "portrait" : "landscape"} className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-black text-white outline-none [&:fullscreen]:h-screen" onMouseMove={revealControls} onMouseLeave={() => setControls(false)} onTouchStart={revealControls} tabIndex={0} aria-label={"视频播放器：" + item.title}
      onKeyDown={event => {
        if ((event.target as HTMLElement).matches("input,select,button")) return;
        if ([" ", "k", "ArrowLeft", "ArrowRight", "f", "m"].includes(event.key)) event.preventDefault();
        if (event.key === " " || event.key === "k") toggle();
        if (event.key === "ArrowLeft") seek(Math.max(0, time - 5));
        if (event.key === "ArrowRight") seek(Math.min(duration, time + 5));
        if (event.key === "f") void expand();
        if (event.key === "m" && video.current) { video.current.muted = !video.current.muted; setMuted(video.current.muted); }
      }}>
      <div data-video-stage className="relative grid min-h-0 w-full flex-1 place-items-center">
        <video ref={attachVideo} aria-label={item.title} playsInline preload="auto" poster={item.coverUrl || undefined} className="absolute inset-0 size-full object-contain" onClick={toggle}
          onLoadStart={() => setLoading(true)}
          onLoadedMetadata={event => {
            const node = event.currentTarget;
            if (node.videoWidth && node.videoHeight) { setSize({ width: node.videoWidth, height: node.videoHeight }); onDimensions(node.videoWidth, node.videoHeight); }
            if (Number.isFinite(node.duration)) setDuration(node.duration);
            if (restore.current.time > 0) {
              node.currentTime = Number.isFinite(node.duration)
                ? Math.min(restore.current.time, Math.max(0, node.duration - 0.1))
                : restore.current.time;
            }
            node.volume = volume; node.muted = muted; node.playbackRate = speed;
          }}
          onCanPlay={event => { setLoading(false); setBuffering(false); if (restore.current.playing) { restore.current.playing = false; void event.currentTarget.play().catch(() => { intentToPlay.current = false; setPlaying(false); }); } }}
          onPlaying={event => { finishedWaiting(); revealControls(); intentToPlay.current = true; setPlaying(true); setLoading(false); setBuffering(false); progress.current.at = performance.now(); if (!firstFrame.current) { firstFrame.current = performance.now() - started.current; event.currentTarget.dataset.firstFrameMs = String(Math.round(firstFrame.current)); } }}
          onPause={() => { finishedWaiting(); setPlaying(false); }} onWaiting={event => { setBuffering(true); if (firstFrame.current && !event.currentTarget.seeking && !recovering.current && !diagnostics.current.waitingAt) { diagnostics.current.stalls++; diagnostics.current.waitingAt = performance.now(); } }} onEnded={() => { finishedWaiting(); setPlaying(false); }}
          onSeeking={() => { progress.current.at = performance.now(); setBuffering(true); }}
          onSeeked={event => { progress.current.at = performance.now(); if (event.currentTarget.readyState >= 3) setBuffering(false); }}
          onStalled={() => { if (intentToPlay.current) setBuffering(true); }}
          onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
          onProgress={event => { const ranges = event.currentTarget.buffered; if (ranges.length) setBuffered(ranges.end(ranges.length - 1)); }}
          onError={() => recover("视频流暂时无法播放，请重新加载。播放地址可能已失效。")}
        />
        {item.platform === "bilibili" && <VideoDanmaku key={item.id} id={item.id} video={video} enabled={danmaku} />}
        {(loading || buffering) && !error && <div role="status" className="pointer-events-none z-10 flex items-center gap-2 rounded-lg bg-black/65 px-4 py-3 text-sm"><LoaderCircle className="animate-spin" size={18} />{loading ? "正在准备播放…" : "正在缓冲…"}</div>}
        {!playing && !loading && !buffering && !error && <button aria-label="播放" onClick={toggle} className="absolute grid size-16 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"><Play size={28} fill="currentColor" /></button>}
        {error && <div role="alert" className="absolute inset-0 z-20 grid place-content-center gap-4 bg-black/85 p-5 text-center"><p className="max-w-md text-sm leading-6">{error}</p><button onClick={reload} className="mx-auto flex items-center gap-2 rounded-md bg-white/15 px-4 py-2 text-sm hover:bg-white/25"><RotateCcw size={15} />重新加载</button></div>}
      </div>
      <div data-player-controls className="absolute inset-x-0 bottom-0 z-20 space-y-1 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-2 pt-10 transition-opacity duration-200">
        <div className="relative flex h-4 items-center">
          <div className="pointer-events-none absolute inset-x-0 h-1 rounded bg-white/15"><span className="block h-full rounded bg-white/30" style={{ width: duration ? Math.min(100, buffered / duration * 100) + "%" : "0%" }} /></div>
          <input aria-label="播放进度" type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration || 1)} disabled={!data || !!error} onChange={event => seek(Number(event.target.value))} className="relative h-4 w-full cursor-pointer accent-violet-400" />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button aria-label={playing ? "暂停" : "播放"} disabled={!data || !!error} className={iconButton} onClick={toggle}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
          {onNext && <button aria-label="播放下一条" className={iconButton} onClick={onNext}><SkipForward size={18} /></button>}
          <span className="mr-auto whitespace-nowrap px-1 text-[11px] tabular-nums text-white/80">{clock(time)} / {clock(duration)}</span>
          {item.platform === "bilibili" && <button aria-label={danmaku ? "关闭弹幕" : "开启弹幕"} aria-pressed={danmaku} title={danmaku ? "关闭弹幕" : "开启弹幕"} className={iconButton + (danmaku ? " text-sky-300" : " opacity-60")} onClick={() => { setDanmaku(!danmaku); localStorage.setItem("opc:danmaku", danmaku ? "off" : "on"); }}><MessageSquareText size={18} /></button>}
          <button aria-label={muted ? "取消静音" : "静音"} className={iconButton + " hidden sm:grid"} onClick={() => { const node = video.current; if (node) { node.muted = !node.muted; setMuted(node.muted); } }}>{muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
          <input aria-label="音量" type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={event => { const value = Number(event.target.value); setVolume(value); setMuted(false); if (video.current) { video.current.volume = value; video.current.muted = false; } }} className="hidden w-16 accent-violet-400 sm:block" />
          <select aria-label="播放速度" value={speed} onChange={event => { setSpeed(Number(event.target.value)); if (video.current) video.current.playbackRate = Number(event.target.value); }} className="!h-8 !w-auto !rounded-md !border-0 !bg-zinc-900 !px-2 !py-0 text-xs !text-white">{[0.5, 1, 1.25, 1.5, 2].map(value => <option key={value} value={value}>{value}×</option>)}</select>
          <select aria-label="视频清晰度" value={data?.quality || "best"} disabled={!data || loading} onChange={event => {
            const chosen = event.target.value;
            if (dash.current?.getRepresentationsByType("video").some(value => value.id === "v" + chosen)) { dash.current.setRepresentationForTypeById("video", "v" + chosen, true); setData(current => current ? { ...current, quality: chosen, label: current.qualities.find(q => q.id === chosen)?.label || chosen } : current); }
            else { snapshot(); failures.current = 0; setLoading(true); setError(""); setQuality(chosen); }
          }} className="!h-8 !w-auto !rounded-md !border-0 !bg-zinc-900 !px-2 !py-0 text-xs !text-white">{data ? data.qualities.map(value => <option key={value.id} value={value.id}>{value.label}</option>) : <option value="best">最高可用</option>}</select>
          <button aria-label="画中画" className={iconButton + " hidden sm:grid"} onClick={async () => { try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await video.current?.requestPictureInPicture(); } catch { /* Browser may not support picture-in-picture. */ } }}><PictureInPicture2 size={17} /></button>
          <button aria-label={fullscreen ? "退出全屏" : "全屏"} className={iconButton} onClick={() => void expand()}>{fullscreen ? <Minimize size={17} /> : <Expand size={17} />}</button>
        </div>
      </div>
      {item.platform === "bilibili" && !fullscreen && <details data-player-settings className="absolute right-3 top-3 z-30 max-w-[calc(100%-1.5rem)] rounded-lg bg-black/65 text-xs text-white/85"><summary className="cursor-pointer px-3 py-2">画质选项</summary><div className="max-w-72 space-y-3 p-3"><p>{data && (size.width ? size.width + " × " + size.height : data.label)} · {ratio < 1 ? "竖屏自适应" : "横屏自适应"}</p><p>{connected ? "已连接 B站 · 按账号权限获取画质" : "当前使用游客画质，连接账号后可重新检测"}</p><div className="flex flex-wrap gap-2"><button className="min-h-9 rounded bg-white/10 px-3 hover:bg-white/20" disabled={connecting} onClick={async () => { setConnecting(true); try { const response = await fetch("/api/bilibili/connection", { method: "POST" }); const result = await response.json(); if (!response.ok) throw new Error(result.error?.message || "连接失败"); setConnectionOpen(true); } catch (error) { toast.error((error as Error).message); } finally { setConnecting(false); } }}>{connecting ? "正在打开…" : connectionOpen ? "等待扫码登录…" : connected ? "重新连接 B站" : "连接 B站"}</button><button className="min-h-9 rounded bg-white/10 px-3 hover:bg-white/20" onClick={() => { snapshot(); cached.clear(); failures.current = 0; setQuality("best"); setLoading(true); setError(""); setRetry(value => value + 1); }}>获取最高画质</button></div></div></details>}
    </div>
  );
}
