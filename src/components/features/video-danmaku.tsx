"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Danmaku } from "@/contracts/watch";

export function VideoDanmaku({ id, video, enabled }: { id: string; video: RefObject<HTMLVideoElement | null>; enabled: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = video.current, overlay = canvas.current;
    if (!enabled || !node || !overlay) return;
    let stopped = false, frame = 0, last = -1, requested = 0;
    const segments = new Map<number, Danmaku[]>(), inflight = new Set<number>();
    const positions = new Map<string, { lane: number; until: number }>();
    let laneFree: number[] = [], fixedFree = [-Infinity, -Infinity], geometry = "";
    const abort = new AbortController();
    async function load(segment: number) {
      if (segments.has(segment) || inflight.has(segment)) return;
      inflight.add(segment);
      try {
        const response = await fetch("/api/videos/" + id + "/watch?kind=danmaku&page=" + segment, { signal: abort.signal });
        const result = await response.json(); if (!response.ok) throw new Error(result.error?.message || "弹幕加载失败");
        if (stopped) return;
        if (segments.size >= 8) segments.delete(segments.keys().next().value!);
        segments.set(segment, result.items); setError(""); last = -1; draw();
      } catch (e) { if (!stopped) setError((e as Error).message); }
      finally { inflight.delete(segment); }
    }
    function draw() {
      if (stopped || !node || !overlay) return;
      const now = node.currentTime, segment = Math.floor(now / 360) + 1;
      if (requested !== segment) { requested = segment; void load(segment); if (segment > 1) void load(segment - 1); }
      if (segment * 360 - now < 12 && now < node.duration - 12) void load(segment + 1);
      const previousTime = last;
      if (Math.abs(last - now) < 1 / 30) return;
      last = now;
      const rect = overlay.getBoundingClientRect(), scale = Math.min(2, window.devicePixelRatio || 1);
      if (overlay.width !== Math.round(rect.width * scale) || overlay.height !== Math.round(rect.height * scale)) { overlay.width = Math.round(rect.width * scale); overlay.height = Math.round(rect.height * scale); }
      const ctx = overlay.getContext("2d"); if (!ctx) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.clearRect(0, 0, rect.width, rect.height);
      const font = rect.width < 500 ? 17 : 22, lanes = Math.max(2, Math.min(10, Math.floor(rect.height * .65 / (font + 12))));
      ctx.font = "600 " + font + "px system-ui,sans-serif"; ctx.textBaseline = "top"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.8)";
      const comments = [...(segments.get(segment - 1) || []), ...(segments.get(segment) || [])];
      const currentGeometry = rect.width + ":" + rect.height;
      if (geometry !== currentGeometry || previousTime > now + .5) { positions.clear(); laneFree = Array(lanes).fill(-Infinity); fixedFree = [-Infinity, -Infinity]; geometry = currentGeometry; }
      for (const [id, position] of positions) if (position.until < now - 30) positions.delete(id);
      for (const dm of comments) {
        const age = now - dm.time, lifetime = dm.mode === 4 || dm.mode === 5 ? 4 : 8;
        if (age < 0 || age > lifetime) continue;
        const width = ctx.measureText(dm.text).width;
        const key = dm.id + ":" + dm.time;
        let position = positions.get(key);
        let x: number, y: number;
        if (dm.mode === 4 || dm.mode === 5) {
          const lane = dm.mode === 4 ? 0 : 1;
          if (!position) { if (dm.time < fixedFree[lane]) continue; fixedFree[lane] = dm.time + 4; position = { lane, until: dm.time + 4 }; positions.set(key, position); }
          x = (rect.width - width) / 2; y = dm.mode === 4 ? rect.height - font - 85 : 16;
        } else {
          const velocity = (rect.width + width) / 8;
          if (!position) { const lane = laneFree.findIndex(free => dm.time >= free); if (lane < 0) continue; laneFree[lane] = dm.time + Math.max(1.4, (width + 40) / velocity); position = { lane, until: dm.time + 8 }; positions.set(key, position); }
          const lane = position.lane;
          x = dm.mode === 6 ? -width + age * velocity : rect.width - age * velocity; y = 16 + lane * (font + 12);
        }
        ctx.fillStyle = "#" + dm.color.toString(16).padStart(6, "0"); ctx.strokeText(dm.text, x, y); ctx.fillText(dm.text, x, y);
      }
    }
    function tick() { draw(); if (!node!.paused && !stopped) frame = requestAnimationFrame(tick); }
    function update() { cancelAnimationFrame(frame); tick(); }
    function seeked() { positions.clear(); laneFree = []; fixedFree = [-Infinity, -Infinity]; geometry = ""; last = -1; update(); }
    function resized() { geometry = ""; last = -1; update(); }
    const resize = new ResizeObserver(resized); resize.observe(overlay);
    node.addEventListener("seeked", seeked);
    for (const event of ["play", "pause", "timeupdate", "ratechange"]) node.addEventListener(event, update);
    update();
    return () => { stopped = true; abort.abort(); cancelAnimationFrame(frame); resize.disconnect(); node.removeEventListener("seeked", seeked); for (const event of ["play", "pause", "timeupdate", "ratechange"]) node.removeEventListener(event, update); };
  }, [id, video, enabled]);
  return enabled && <><canvas ref={canvas} data-danmaku-layer aria-label="视频弹幕" className="pointer-events-none absolute inset-0 z-[2] size-full" />{error && <span role="status" className="pointer-events-none absolute left-3 top-3 z-10 max-w-[85%] rounded bg-black/65 px-2 py-1 text-xs text-white">{error}</span>}</>;
}
