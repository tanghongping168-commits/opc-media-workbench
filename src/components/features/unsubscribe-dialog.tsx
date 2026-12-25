"use client";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client-api";
import { notifyCategoryChange } from "./video-category-picker";
type Preview = { removeVideos: number; savedVideos: number; sharedVideos: number; libraryVideos: number };
export function UnsubscribeDialog({ source, onDone }: { source: { id: string; name: string }; onDone: () => void }) {
  const [open, setOpen] = useState(false), [preview, setPreview] = useState<Preview | null>(null), [loading, setLoading] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState("");
  const [keepSaved, setKeepSaved] = useState(false);
  async function inspect() {
    setOpen(true); setPreview(null); setKeepSaved(false); setLoading(true); setError("");
    try { setPreview(await api<Preview>("/api/sources/" + source.id)); } catch (error) { setError((error as Error).message); } finally { setLoading(false); }
  }
  async function remove() {
    if (!preview || pending) return;
    setPending(true); setError("");
    try {
      const result = await api<{ keptVideos?: number }>("/api/sources/" + source.id, { confirmed: true, keepSaved }, "DELETE");
      window.dispatchEvent(new CustomEvent("opc:subscription-removed", { detail: { sourceId: source.id } }));
      notifyCategoryChange(); onDone(); setOpen(false);
      toast.success(result.keptVideos ? `已取消订阅，${result.keptVideos} 个收藏已保留在资料库` : "已取消订阅");
    } catch (error) { setError((error as Error).message); } finally { setPending(false); }
  }
  return <><Button type="button" size="sm" variant="ghost" className="text-destructive hover:bg-destructive/5 hover:text-destructive" onClick={inspect}><Trash2 size={14} />取消订阅并移除视频</Button>
    <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}><DialogContent showCloseButton={!pending} className="sm:max-w-md"><DialogHeader><DialogTitle>取消订阅「{source.name}」？</DialogTitle><DialogDescription>停止自动更新。你可以选择将已收藏的视频和逐字稿保留在资料库。</DialogDescription></DialogHeader>
      {loading && <p role="status" className="text-sm text-muted-foreground">正在确认影响范围…</p>}
      {preview && <div className="space-y-3 rounded-xl border p-4">
        <p className="text-sm">将移除 {preview.removeVideos - (keepSaved ? preview.savedVideos : 0)} 个已导入视频。</p>
        {preview.savedVideos > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={keepSaved} disabled={pending} onChange={event => setKeepSaved(event.target.checked)} />将 {preview.savedVideos} 个收藏保留到资料库</label>}
        {preview.libraryVideos > 0 && <p className="text-xs text-muted-foreground">已有 {preview.libraryVideos} 个视频保留在资料库。</p>}
        {preview.sharedVideos > 0 && <p className="text-xs text-muted-foreground">另有 {preview.sharedVideos} 个视频由其他订阅保留。</p>}
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>保留订阅</Button><Button variant="destructive" disabled={!preview || pending} onClick={remove}>{pending ? "正在处理…" : "确认取消订阅"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </>;
}
