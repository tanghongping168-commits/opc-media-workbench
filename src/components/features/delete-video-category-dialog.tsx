"use client";
import { useState } from "react";
import { toast } from "sonner";
import { DEFAULT_VIDEO_CATEGORY } from "@/contracts/video-categories";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { notifyCategoryChange } from "./video-category-picker";

export function DeleteVideoCategoryDialog({ name, onClose, onDeleted }: { name: string; onClose: () => void; onDeleted?: () => void | Promise<unknown> }) {
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  async function remove() {
    if (pending || name === DEFAULT_VIDEO_CATEGORY) return;
    setPending(true); setError("");
    try {
      await api("/api/video-categories/manage", { action: "delete", name, confirmed: true });
      notifyCategoryChange({ from: name, to: DEFAULT_VIDEO_CATEGORY });
      toast.success(`已删除分类「${name}」`);
      onClose();
      await onDeleted?.();
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent showCloseButton={!pending} className="sm:max-w-md" onEscapeKeyDown={event => { if (pending) event.preventDefault(); }} onInteractOutside={event => { if (pending) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>删除这个分类？</DialogTitle>
        <DialogDescription>「{name}」是 视频与贴文共用的分类。确认后，其中的博主将移到「未分类」，内容、收藏和订阅都会保留。</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" autoFocus variant="outline" disabled={pending} onClick={onClose}>取消</Button>
        <Button type="button" variant="destructive" disabled={pending || name === DEFAULT_VIDEO_CATEGORY} onClick={remove}>{pending ? "删除中…" : "确认删除分类"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
