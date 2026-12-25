"use client";

import { useRef, useState, type FormEvent } from "react";
import { Archive, BookmarkPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/client-api";
import { Action } from "./shared";

export function KeepInLibrary({ itemId, initiallyKept = false }: { itemId: string; initiallyKept?: boolean }) {
  const [kept, setKept] = useState(initiallyKept);
  return <Action disabled={kept || initiallyKept} run={async () => {
    await api("/api/library", { kind: "keep", itemId });
    setKept(true);
    toast.success("已加入资料库");
  }}><Archive size={14} />{kept || initiallyKept ? "已在资料库" : "加入资料库"}</Action>;
}

type ExcerptProps = { itemId: string; versionId: string; text: string; blockId?: string; segmentIndex?: number };

export function AddExcerpt({ itemId, versionId, text, blockId, segmentIndex }: ExcerptProps) {
  const selection = useRef("");
  const [draft, setDraft] = useState<{ quote: string; topic: string } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function selectedText(button: HTMLButtonElement) {
    const range = window.getSelection();
    const parent = button.closest("[data-excerpt-block]");
    const quote = range?.toString().trim() || "";
    return quote && range?.anchorNode && range.focusNode && parent?.contains(range.anchorNode) && parent.contains(range.focusNode) && text.includes(quote) ? quote : "";
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    try {
      await api("/api/library", { kind: "excerpt", itemId, versionId, blockId, segmentIndex, ...draft });
      setDraft(null);
      toast.success("摘录已加入资料库");
    } catch (error) {
      setError((error as Error).message);
    } finally { setSaving(false); }
  }

  return <>
    <Button type="button" size="sm" variant="ghost" title="保存摘录" className="shrink-0 text-muted-foreground" onPointerDown={event => {
      selection.current = selectedText(event.currentTarget);
      if (selection.current && event.pointerType === "mouse") event.preventDefault();
    }} onClick={event => {
      const quote = selection.current || selectedText(event.currentTarget) || text;
      selection.current = "";
      setError("");
      setDraft({ quote: quote.trim().slice(0, 20000), topic: "" });
    }}><BookmarkPlus size={15} />摘录</Button>
    {draft && <Dialog open onOpenChange={next => { if (!next && !saving) setDraft(null); }}>
      <DialogContent showCloseButton={!saving}>
        <DialogHeader><DialogTitle>保存摘录</DialogTitle><DialogDescription>将选中的文字和原文位置保存到专题。</DialogDescription></DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <label className="field">专题<input required value={draft.topic} maxLength={80} onChange={event => setDraft({ ...draft, topic: event.target.value })} placeholder="输入专题名称" /></label>
          <label className="field">摘录<textarea required rows={5} value={draft.quote} maxLength={20000} onChange={event => setDraft({ ...draft, quote: event.target.value })} className="w-full rounded-md border bg-background p-2 text-sm" /></label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button disabled={saving || !draft.topic.trim() || !draft.quote.trim()} type="submit">{saving ? "正在保存…" : "保存到专题"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>}
  </>;
}
