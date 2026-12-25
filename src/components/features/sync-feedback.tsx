"use client";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import type { CreatorView } from "@/contracts/bilibili";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client-api";
import { CreatorAvatar, CreatorSyncState } from "./bilibili-settings";
import { PlatformIcon } from "./platform-icon";
import { Action, stamp, Status } from "./shared";

export const needsSyncAttention = (source: CreatorView) => source.status === "active" && !!source.lastError && !source.activeJob;
export function CurrentCreatorSyncNotice({ source, onDetails }: { source: CreatorView | undefined; onDetails: () => void }) {
  if (!source || (!source.activeJob && !needsSyncAttention(source))) return null;
  return <div role="status" aria-label="当前博主同步状态" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3 text-xs leading-6">
    <div className="flex flex-wrap items-center gap-x-2"><span className="font-medium">{source.name}</span><CreatorSyncState source={source} /></div>
    <button type="button" className="rounded-md px-2 text-primary hover:bg-accent/50" onClick={onDetails}>查看同步详情 →</button>
  </div>;
}
export function SyncFeedbackDialog({ open, onOpenChange, sources, focusId, onFocusChange, onRefresh, onShowCreator, onManage, onReturnFocus, error, loading }: {
  open: boolean; onOpenChange: (value: boolean) => void; sources: CreatorView[];
  focusId: string | null; onFocusChange: (id: string | null) => void;
  onRefresh: () => void; onShowCreator: (source: CreatorView) => void;
  onManage: (source: CreatorView) => void; onReturnFocus: () => void; error: string; loading: boolean;
}) {
  const issues = sources.filter(needsSyncAttention), syncing = sources.filter(source => source.status === "active" && source.activeJob);
  const [tab, setTab] = useState("attention");
  const managing = useRef(false);
  useEffect(() => { if (open) managing.current = false; }, [open]);
  const scoped = sources.find(source => source.id === focusId);
  const visible = scoped ? [scoped] : tab === "all" ? sources : sources.filter(source => needsSyncAttention(source) || (source.status === "active" && source.activeJob));
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" onCloseAutoFocus={event => { event.preventDefault(); if (!managing.current) onReturnFocus(); }}>
    <DialogHeader><DialogTitle className="text-xl">同步状态</DialogTitle><DialogDescription>集中查看博主的同步进度与异常。这里的提示不会打断其他博主的视频浏览。</DialogDescription></DialogHeader>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/40 px-4 py-3"><p className="flex flex-wrap gap-4 text-xs"><span className={issues.length ? "text-destructive" : "text-muted-foreground"}>{issues.length} 位需要处理</span><span className="text-muted-foreground">{syncing.length} 位正在同步</span></p><Button size="sm" variant="ghost" onClick={onRefresh}><RefreshCw size={14} />刷新状态</Button></div>
    <Status loading={!sources.length && loading} error={error} retry={onRefresh} />
    {scoped ? <div className="flex items-center justify-between gap-2 text-xs"><span className="font-medium">当前查看：{scoped.name}</span><button className="text-primary" onClick={() => { setTab("all"); onFocusChange(null); }}>查看全部博主</button></div> : <div role="group" aria-label="同步状态范围" className="flex w-fit rounded-lg bg-muted p-1">{[{ id: "attention", label: "待处理与进行中" }, { id: "all", label: "全部博主" }].map(item => <button key={item.id} aria-pressed={tab === item.id} className="rounded-md px-3 py-2 text-xs text-muted-foreground transition-colors aria-pressed:bg-background aria-pressed:text-foreground" onClick={() => setTab(item.id)}>{item.label}</button>)}</div>}
    <div className="space-y-3">
      {visible.map(source => <article key={source.id} className="rounded-xl border p-4" aria-label={"同步状态：" + source.name}>
        <div className="flex items-start gap-3"><CreatorAvatar source={source} small /><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h3 className="truncate text-sm font-medium">{source.name}</h3><PlatformIcon platform={source.type} /></div><div className="mt-1 text-xs"><CreatorSyncState source={source} /></div></div></div>
        {source.lastError && !source.activeJob && <div className="mt-3 rounded-lg bg-destructive/5 p-3"><p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-destructive"><AlertCircle size={13} />{source.status === "paused" ? "上次同步提示" : "同步未完成"}</p><p className="break-words text-xs leading-6 text-muted-foreground">{source.lastError}</p><p className="mt-1 text-[11px] text-muted-foreground">已导入的视频仍可浏览。</p></div>}
        <p className="mt-3 text-[11px] leading-5 text-muted-foreground">上次完整同步：{stamp(source.lastSuccessAt)}{source.status === "active" ? " · 下次检查：" + stamp(source.nextCheckAt) : " · 已暂停自动同步"}</p>
        <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="ghost" onClick={() => { onShowCreator(source); onOpenChange(false); }}>查看该博主</Button><Action disabled={source.status !== "active" || !!source.activeJob} run={() => api("/api/sources/" + source.id + "/sync", {})} onDone={onRefresh}><RefreshCw size={13} />{source.lastError ? "重试同步" : "立即同步"}</Action><Button size="sm" variant="outline" onClick={() => { managing.current = true; onOpenChange(false); onManage(source); }}>{source.type === "douyin" ? "管理订阅 / 完成验证" : "管理订阅"}</Button></div>
      </article>)}
      {!visible.length && !loading && !error && <div className="rounded-xl border border-dashed p-8 text-center"><CheckCircle2 size={28} className="mx-auto mb-3 text-muted-foreground/60" /><p className="text-sm font-medium">{sources.length ? "暂时没有需要处理的同步" : "还没有视频订阅"}</p><p className="mt-2 text-xs text-muted-foreground">{sources.length ? "可切换到全部博主查看同步记录。" : "添加博主后，这里会显示同步状态。"}</p></div>}
    </div>
  </DialogContent></Dialog>;
}
