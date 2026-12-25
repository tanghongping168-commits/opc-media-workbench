"use client";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEFAULT_VIDEO_CATEGORY, type VideoCategory } from "@/contracts/video-categories";
import { useResource } from "./shared";

export function notifyCategoryChange(change?: { from: string; to: string }) {
  if (change) window.dispatchEvent(new CustomEvent("opc:category-change", { detail: change }));
  window.dispatchEvent(new Event("opc:categories-updated"));
  window.dispatchEvent(new Event("opc:subscriptions-updated"));
}
export function useVideoCategories() {
  const resource = useResource<VideoCategory[]>("/api/video-categories");
  const reload = resource.reload;
  useEffect(() => {
    window.addEventListener("opc:categories-updated", reload);
    window.addEventListener("opc:subscriptions-updated", reload);
    return () => {
      window.removeEventListener("opc:categories-updated", reload);
      window.removeEventListener("opc:subscriptions-updated", reload);
    };
  }, [reload]);
  return resource;
}
export function NewVideoCategory({ onCreated, compact = false }: { onCreated?: (name: string) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false), [name, setName] = useState(""), [pending, setPending] = useState(false), [error, setError] = useState("");
  async function create() {
    if (!name.trim() || pending) return;
    setPending(true); setError("");
    try {
      const category = await api<VideoCategory>("/api/video-categories", { name: name.trim() });
      notifyCategoryChange(); onCreated?.(category.name); setOpen(false); setName("");
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }
  return <>
    <Button type="button" variant="ghost" size="sm" className={compact ? "!h-7 !px-1.5 text-xs" : "!px-2 text-xs"} onClick={() => { setError(""); setOpen(true); }} aria-label="新建博主类型"><Plus size={13} />{compact ? null : "新建类型"}</Button>
    <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}>
      <DialogContent className="sm:max-w-sm" showCloseButton={!pending}>
        <DialogHeader><DialogTitle>新建博主类型</DialogTitle><DialogDescription>例如 AI、认知、理财。视频与贴文共用这些类型，名称由你决定。</DialogDescription></DialogHeader>
        <label className="field">类型名称<input autoFocus value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="输入类型名称" onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void create(); } }} /></label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>取消</Button><Button type="button" disabled={pending || !name.trim()} onClick={create}>{pending ? "创建中…" : "创建类型"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
export function VideoCategoryPicker({ value, onChange, label = "博主类型" }: { value: string; onChange: (value: string) => void; label?: string }) {
  const resource = useVideoCategories();
  const names = [...new Set([DEFAULT_VIDEO_CATEGORY, ...(resource.data ?? []).map(category => category.name), value])].filter(Boolean);
  return <div className="min-w-0">
    <div className="flex items-end gap-1">
      <label className="field min-w-0 flex-1">{label}<select value={value} onChange={event => onChange(event.target.value)}>{names.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
      <NewVideoCategory onCreated={onChange} />
    </div>
    {resource.error && <p role="alert" className="mt-1 text-xs text-destructive">类型读取失败。<button type="button" className="underline" onClick={resource.reload}>重试</button></p>}
  </div>;
}
