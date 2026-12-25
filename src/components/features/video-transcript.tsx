"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Download, FileText, LoaderCircle, RefreshCw, Square } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { timestamp, transcriptSrt, type TranscriptView } from "@/contracts/transcript";
import type { VideoView } from "@/contracts/bilibili";
import { AddExcerpt } from "./add-excerpt";

export function TranscriptDialog({ item, close }: { item: VideoView | null; close: () => void }) {
  return <Dialog open={!!item} onOpenChange={open => { if (!open) close(); }}><DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-2xl"><DialogHeader><DialogTitle>口播逐字稿</DialogTitle><DialogDescription className="truncate">{item?.title}</DialogDescription></DialogHeader>{item && <div className="min-h-0 overflow-y-auto"><VideoTranscript key={item.id} id={item.id} title={item.title} /></div>}</DialogContent></Dialog>;
}

export function VideoTranscript({ id, title, onSeek, highlightTime, version }: { id: string; title: string; onSeek?: (seconds: number) => void; highlightTime?: number; version?: string }) {
  const [data, setData] = useState<TranscriptView | null>(null), [error, setError] = useState(""), [pending, setPending] = useState(false);
  const alive = useRef(true), request = useRef(0);
  const highlighted = useRef<HTMLDivElement>(null);
  const path = "/api/videos/" + id + "/transcript" + (version ? "?version=" + encodeURIComponent(version) : "");
  const load = useCallback(async () => {
    const sequence = ++request.current;
    try {
      const result = await api<TranscriptView>(path);
      if (alive.current && sequence === request.current) { setData(result); setError(""); }
    } catch (error) { if (alive.current && sequence === request.current) setError((error as Error).message); }
  }, [path]);
  const active = data?.job?.status === "queued" || data?.job?.status === "running";
  useEffect(() => {
    alive.current = true;
    let mounted = true;
    const sequence = ++request.current;
    if (!id.startsWith("preview-")) api<TranscriptView>(path).then(result => {
      if (mounted && sequence === request.current) { setData(result); setError(""); }
    }).catch(error => { if (mounted && sequence === request.current) setError(error.message); });
    return () => { mounted = false; alive.current = false; };
  }, [id, path]);
  useEffect(() => { if (!active) return; const timer = setInterval(() => void load(), 2000); return () => clearInterval(timer); }, [active, load]);
  const transcript = data?.transcript;
  const highlightedIndex = highlightTime === undefined ? -1 : (transcript?.segments.findIndex(segment =>
    Math.abs(segment.start - highlightTime) < 0.002 || (highlightTime > segment.start && highlightTime < segment.end)) ?? -1);
  useEffect(() => { highlighted.current?.scrollIntoView({ block: "nearest" }); }, [transcript?.id, highlightedIndex]);
  async function start() {
    setPending(true); setError("");
    try { await api("/api/videos/" + id + "/transcript", {}, "POST"); await load(); }
    catch (error) { if (alive.current) setError((error as Error).message); }
    finally { if (alive.current) setPending(false); }
  }
  async function cancel() {
    if (!data?.job) return;
    setPending(true);
    try { await api("/api/jobs/" + data.job.id + "/cancel", {}, "POST"); await load(); }
    catch (error) { if (alive.current) setError((error as Error).message); }
    finally { if (alive.current) setPending(false); }
  }
  function download(format: "txt" | "srt") {
    if (!data?.transcript) return;
    const text = format === "txt" ? data.transcript.text : transcriptSrt(data.transcript.segments);
    const url = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = (title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 100).trim() || "口播逐字稿") + "." + format; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (id.startsWith("preview-")) return <p className="p-6 text-sm leading-7 text-muted-foreground">相关推荐目前是临时预览。请订阅对应博主，再从视频列表提取逐字稿。</p>;
  return <section aria-label="口播逐字稿" className="space-y-4 p-5 text-foreground">
    <p className="text-xs leading-6 text-muted-foreground">优先读取平台字幕，没有可用字幕时在本机识别音频。保留原话，不自动改写；识别内容可能有误，可对照视频核查。</p>
    {error && <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm"><p>{error}</p><Button variant="ghost" size="sm" onClick={load}><RefreshCw size={14} />刷新状态</Button></div>}
    {!data && !error && <p role="status" className="flex items-center gap-2 py-8 text-sm"><LoaderCircle size={16} className="animate-spin" />读取提取记录…</p>}
    {data && !transcript && <div className="rounded-xl border bg-muted/25 p-5">
      {active ? <><p role="status" className="flex items-center gap-2 text-sm"><LoaderCircle size={16} className="shrink-0 animate-spin" />{data.job?.message || "正在排队提取口播文案…"}</p><p className="mt-3 text-xs leading-6 text-muted-foreground">关闭窗口或刷新页面后，后台仍会继续处理。</p><Button className="mt-4" size="sm" variant="outline" disabled={pending} onClick={cancel}><Square size={13} />停止提取</Button></> : <>
        {data.job?.status === "failed" && <p role="alert" className="mb-4 text-sm text-destructive">{data.job.errorMessage || "提取未完成，请重试。"}</p>}
        {data.job?.status === "cancelled" && <p className="mb-4 text-sm text-muted-foreground">上次提取已停止。</p>}
        <Button disabled={pending} onClick={start}>{pending ? <LoaderCircle size={16} className="animate-spin" /> : <FileText size={16} />}{data.job ? "重新提取口播" : "开始提取口播"}</Button>
        <p className="mt-3 text-xs leading-6 text-muted-foreground">本地识别无需 API 密钥。较长的视频需要一些时间，当前支持 2 小时以内的视频。</p>
      </>}
    </div>}
    {transcript && <>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{transcript.method === "platform-subtitle" ? "来源：平台字幕" : "来源：本地语音识别"} · {transcript.segments.length} 段</span><div className="flex flex-wrap gap-1"><Button variant="outline" size="sm" onClick={async () => { try { await navigator.clipboard.writeText(transcript.text); toast.success("逐字稿已复制"); } catch { toast.error("复制失败，请选择下方文字后复制。"); } }}><Copy size={14} />复制全文</Button><Button variant="ghost" size="sm" onClick={() => download("txt")}><Download size={14} />TXT</Button><Button variant="ghost" size="sm" onClick={() => download("srt")}>SRT</Button></div></div>
      <div className="space-y-1">{transcript.segments.map((segment, index) => {
        const activeMatch = index === highlightedIndex;
        return <div key={index} ref={activeMatch ? highlighted : undefined} aria-current={activeMatch || undefined} data-excerpt-block={index} className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-lg p-2.5 ${activeMatch ? "bg-primary/10 ring-1 ring-primary/30" : "hover:bg-muted/40"}`}>
          {onSeek ? <button type="button" className="self-start rounded text-xs tabular-nums text-primary hover:underline" aria-label={"跳转到 " + timestamp(segment.start)} onClick={() => onSeek(segment.start)}>{timestamp(segment.start)}</button> : <time className="pt-1 text-xs tabular-nums text-muted-foreground">{timestamp(segment.start)}</time>}
          <p className="whitespace-pre-wrap break-words text-sm leading-7">{segment.text}</p>
          <div className="col-start-2 justify-self-end"><AddExcerpt itemId={id} versionId={transcript.id} segmentIndex={index} text={segment.text} /></div>
        </div>;
      })}</div>
    </>}
  </section>;
}
