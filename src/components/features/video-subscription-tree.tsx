"use client";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ContextMenu } from "radix-ui";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ArrowRight, ArrowRightLeft, ChevronDown, Folder, GripVertical, Layers, Radio, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { CreatorView } from "@/contracts/bilibili";
import { DEFAULT_VIDEO_CATEGORY, videoPlatforms, type CategoryView } from "@/contracts/video-categories";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { api } from "@/lib/client-api";
import { CreatorAvatar } from "./bilibili-settings";
import { PlatformIcon } from "./platform-icon";
import { NewVideoCategory, notifyCategoryChange, useVideoCategories } from "./video-category-picker";
import { CategoryManager } from "./category-manager";
import { DeleteVideoCategoryDialog } from "./delete-video-category-dialog";
import { useMotionPreference } from "@/components/providers";
import { useFolderExpansion } from "./use-folder-expansion";

const VIEW_KEY = "opc:video-category-view";
function viewSnapshot(): CategoryView {
  try { return localStorage.getItem(VIEW_KEY) === "type" ? "type" : "source"; } catch { return "source"; }
}
function subscribeView(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(VIEW_KEY, callback);
  return () => { window.removeEventListener("storage", callback); window.removeEventListener(VIEW_KEY, callback); };
}
type Selection = { sourceId: string; folder: string; platform: string };
type Props = {
  creators: CreatorView[];
  platforms?: readonly { id: string; label: string }[];
  contentLabel?: string;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  onChanged: () => void | Promise<unknown>;
};
type Move = { source: CreatorView; to: string };

export function VideoSubscriptionTree({ creators, selection, onSelect, onChanged, platforms = videoPlatforms, contentLabel = "视频" }: Props) {
  const categories = useVideoCategories();
  const { reduced } = useMotionPreference(), modeId = useId();
  const mode = useSyncExternalStore(subscribeView, viewSnapshot, () => "source" as CategoryView);
  const [active, setActive] = useState<CreatorView | null>(null), [move, setMove] = useState<Move | null>(null), [pending, setPending] = useState(false), [error, setError] = useState("");
  const [deleteCategory, setDeleteCategory] = useState<string | null>(null);
  const focusSource = useRef<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }), useSensor(KeyboardSensor));
  const names = [...new Set([...(categories.data ?? []).map(category => category.name), ...creators.map(source => source.folder)])].filter(name => name !== DEFAULT_VIDEO_CATEGORY).concat(DEFAULT_VIDEO_CATEGORY);
  function setMode(value: CategoryView) {
    try { localStorage.setItem(VIEW_KEY, value); } catch { /* Browser may disable storage. */ }
    window.dispatchEvent(new Event(VIEW_KEY));
  }
  function requestMove(source: CreatorView, to: string) {
    focusSource.current = source.id; setError(""); setMove({ source, to });
  }
  function dragEnd(event: DragEndEvent) {
    const source = active, target = event.over?.data.current;
    setActive(null);
    if (!source || !target || (target.platform && target.platform !== source.type) || target.folder === source.folder) return;
    requestMove(source, target.folder);
  }
  async function confirmMove() {
    if (!move || pending || move.to === move.source.folder) return;
    setPending(true); setError("");
    try {
      await api("/api/sources/" + move.source.id, { folder: move.to, expectedFolder: move.source.folder }, "PATCH");
      // Follow a selected creator into their new category; refresh a selected old category.
      if (selection.sourceId === move.source.id) onSelect({ sourceId: move.source.id, folder: "", platform: move.source.type });
      await onChanged(); notifyCategoryChange();
      toast.success(`已将「${move.source.name}」移到「${move.to}」`); setMove(null);
    } catch (error) { setError((error as Error).message); onChanged(); }
    finally { setPending(false); }
  }
  const bucket = (name: string, platform?: string) => <CategoryBucket
    key={(platform || "all") + ":" + name}
    name={name} platform={platform} sources={creators.filter(source => source.folder === name && (!platform || source.type === platform))}
    selected={selection.folder === name && selection.platform === (platform || "all") && !selection.sourceId}
    sourceId={selection.sourceId} dragging={active} disabled={!!move || !!deleteCategory}
    onSelect={() => onSelect({ sourceId: "", folder: name, platform: platform || "all" })}
    onCreator={source => onSelect({ sourceId: source.id, folder: "", platform: source.type })}
    onMove={source => requestMove(source, source.folder)}
    onDelete={() => setDeleteCategory(name)}
  />;
  return <div className="min-w-0">
    <div className="mb-3 mt-6 flex items-center justify-between gap-1 px-1">
      <span className="text-sm font-semibold">博主分类</span>
      <CategoryManager members={creators} onChanged={onChanged} contentLabel={contentLabel} />
    </div>
    <div role="group" aria-label="分类方式" className="mb-3 grid grid-cols-2 rounded-lg bg-muted/60 p-1">
      {([{ value: "source", label: "按来源", icon: Radio }, { value: "type", label: "按类型", icon: Layers }] as const).map(item => <button key={item.value} type="button" disabled={!!active || pending} aria-pressed={mode === item.value} onClick={() => setMode(item.value)} className="relative flex items-center justify-center gap-1.5 rounded-lg px-1 py-2.5 text-xs text-muted-foreground transition-colors aria-pressed:text-foreground">{mode === item.value && <motion.span layoutId={modeId} className="absolute inset-0 rounded-lg border border-border/50 bg-background shadow-sm" transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 36 }} />}<item.icon size={13} className="relative" /><span className="relative">{item.label}</span></button>)}
    </div>
    {categories.error && <p role="alert" className="mb-2 text-xs text-destructive">类型读取失败，已显示现有分组。<button type="button" className="underline" onClick={categories.reload}>重试</button></p>}
    <DndContext sensors={sensors} collisionDetection={args => args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)} onDragStart={event => { const source = creators.find(source => source.id === event.active.id); if (source) { focusSource.current = source.id; setActive(source); } }} onDragCancel={() => setActive(null)} onDragEnd={dragEnd}
      accessibility={{ screenReaderInstructions: { draggable: "空格开始拖动，方向键移动，空格放下，Esc 取消。也可使用旁边的修改类型按钮。" }, announcements: {
        onDragStart: ({ active }) => `正在移动${creators.find(source => source.id === active.id)?.name || "博主"}。`,
        onDragOver: ({ over }) => over ? `目标类型：${over.data.current?.folder}。放下后还需确认。` : "移出类型区域，放下将取消。",
        onDragEnd: ({ over }) => over ? "拖动结束，请在弹窗确认是否修改。" : "已取消移动。",
        onDragCancel: () => "已取消移动，分类未修改。",
      } }}>
      <AnimatePresence mode="wait" initial={false}><motion.div key={mode} data-category-view={mode} className="space-y-3" initial={reduced ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }} transition={{ duration: reduced ? 0 : .14 }}>
        {mode === "type" ? names.map(name => bucket(name)) : platforms.map(platform => {
          const members = creators.filter(source => source.type === platform.id);
          const used = names.filter(name => members.some(source => source.folder === name));
          const unused = names.filter(name => !used.includes(name));
          return <TreeFolder key={platform.id} folder={JSON.stringify(["platform", platform.id])} label={"来源：" + platform.label} forceOpen={active?.type === platform.id}
            header={<button type="button" onClick={() => onSelect({ sourceId: "", folder: "", platform: platform.id })} aria-pressed={selection.platform === platform.id && !selection.sourceId && !selection.folder} className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1.5 text-left aria-pressed:bg-primary/10 aria-pressed:text-primary"><PlatformIcon platform={platform.id} /><span className="flex-1 font-medium">{platform.label}</span><span className="text-[11px] tabular-nums text-muted-foreground">{members.reduce((sum, source) => sum + source.videoCount, 0)}</span></button>}>
            <div className="ml-2 border-l border-border/70 pl-1">
              {used.map(name => bucket(name, platform.id))}
              {active ? unused.map(name => bucket(name, platform.id)) : unused.length > 0 && <TreeFolder folder={JSON.stringify(["other", platform.id])} label={platform.label + "其他类型"} compact header={<span className="min-w-0 flex-1 text-[11px] text-muted-foreground">其他类型 · {unused.length}</span>}>{unused.map(name => bucket(name, platform.id))}</TreeFolder>}
              {!members.length && !active && <p className="px-2 py-2 text-[11px] text-muted-foreground">暂无{platform.label}博主</p>}
            </div>
          </TreeFolder>;
        })}
      </motion.div></AnimatePresence>
      <DragOverlay zIndex={60}>{active && <div className="flex max-w-56 items-center gap-2 rounded-lg border border-primary/30 bg-background p-3 text-xs shadow-xl"><GripVertical size={13} /><CreatorAvatar source={active} small /><span className="truncate">{active.name}</span><PlatformIcon platform={active.type} /></div>}</DragOverlay>
    </DndContext>
    <div className="mt-4 flex items-center justify-between border-t border-border/50 pt-3"><p className="px-1 text-[11px] leading-5 text-muted-foreground">拖动整理，确认后保存。</p><NewVideoCategory compact /></div>
    <Dialog open={!!move} onOpenChange={open => { if (!open && !pending) setMove(null); }}>
      <DialogContent showCloseButton={!pending} className="sm:max-w-md" onCloseAutoFocus={event => {
        const id = focusSource.current;
        if (id) { const handle = document.querySelector<HTMLButtonElement>(`[data-drag-source="${id}"]`); if (handle) { event.preventDefault(); handle.focus(); } }
      }}>
        <DialogHeader><DialogTitle>确认修改博主类型？</DialogTitle><DialogDescription>确认后会更新这个博主及其{contentLabel}所属的类型；来源与收藏状态保持不变。</DialogDescription></DialogHeader>
        {move && <>
          <div className="flex items-center gap-2 rounded-lg bg-muted/50 p-3"><CreatorAvatar source={move.source} small /><span className="min-w-0 flex-1 truncate text-sm font-medium">{move.source.name}</span><PlatformIcon platform={move.source.type} /></div>
          <div className="flex min-w-0 items-center gap-3 text-sm"><span className="min-w-0 flex-1 truncate text-muted-foreground" title={move.source.folder}>{move.source.folder}</span><ArrowRight size={15} className="shrink-0 text-muted-foreground" /><label className="field min-w-0 flex-1"><span className="sr-only">目标类型</span><select disabled={pending} value={move.to} onChange={event => { setError(""); setMove({ ...move, to: event.target.value }); }}>{names.map(name => <option key={name} value={name}>{name}</option>)}</select></label></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => setMove(null)}>取消</Button><Button type="button" disabled={pending || move.to === move.source.folder} onClick={confirmMove}>{pending ? "保存中…" : "确认修改"}</Button></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
    {deleteCategory && <DeleteVideoCategoryDialog key={deleteCategory} name={deleteCategory} onClose={() => setDeleteCategory(null)} onDeleted={onChanged} />}
  </div>;
}

function FolderContents({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  const { reduced } = useMotionPreference();
  return <AnimatePresence initial={false}>{open && <motion.div id={id} initial={reduced ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : .18 }} className="overflow-hidden">{children}</motion.div>}</AnimatePresence>;
}

function TreeFolder({ folder, label, forceOpen = false, compact = false, header, children }: { folder: string; label: string; forceOpen?: boolean; compact?: boolean; header: ReactNode; children: ReactNode }) {
  const { expanded, setExpanded } = useFolderExpansion(folder);
  const id = useId(), open = expanded || forceOpen;
  const toggle = <><ChevronDown size={12} className={cn("shrink-0 transition-transform", !open && "-rotate-90")} />{compact && header}</>;
  return <div className="rounded-lg border border-transparent">
    <div className="flex min-w-0 items-center gap-1 rounded-md py-1 text-xs">
      <button type="button" aria-label={(open ? "收起" : "展开") + label} aria-expanded={open} aria-controls={id} disabled={forceOpen} onClick={() => setExpanded(!expanded)} className={cn("flex shrink-0 items-center gap-1 rounded hover:bg-accent", compact ? "min-w-0 flex-1 px-1 py-1.5 text-left" : "size-6 justify-center")}>{toggle}</button>
      {!compact && header}
    </div>
    <FolderContents open={open} id={id}>{children}</FolderContents>
  </div>;
}

type BucketProps = {
  name: string; platform?: string; sources: CreatorView[]; selected: boolean; sourceId: string;
  dragging: CreatorView | null; disabled: boolean; onSelect: () => void;
  onCreator: (source: CreatorView) => void; onMove: (source: CreatorView) => void; onDelete: () => void;
};
function CategoryBucket({ name, platform, sources, selected, sourceId, dragging, disabled, onSelect, onCreator, onMove, onDelete }: BucketProps) {
  const { expanded, setExpanded } = useFolderExpansion(JSON.stringify(["category", platform || "all", name]));
  const id = useId(), open = expanded || !!dragging;
  const openingDialog = useRef(false);
  const blocked = !!dragging && ((!!platform && dragging.type !== platform) || dragging.folder === name);
  const { setNodeRef, isOver } = useDroppable({ id: JSON.stringify([platform || "all", name]), data: { folder: name, platform }, disabled: blocked });
  return <div ref={setNodeRef} data-drop-category={name} data-drop-platform={platform || "all"} className={cn("rounded-lg border border-transparent p-0.5 transition-colors", isOver && "border-primary/50 bg-primary/10", dragging && !blocked && "border-dashed border-primary/25", dragging && blocked && "opacity-45")}>
    <ContextMenu.Root modal={false}>
    <ContextMenu.Trigger asChild disabled={disabled || !!dragging}><div className="flex min-w-0 items-center">
      <button type="button" aria-label={(open ? "收起类型：" : "展开类型：") + name} aria-expanded={open} aria-controls={id} disabled={!!dragging} className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent" onClick={() => setExpanded(!expanded)}><ChevronDown size={11} className={cn("transition-transform", !open && "-rotate-90")} /></button>
      <button type="button" aria-pressed={selected} onClick={onSelect} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-2 pr-1 text-xs aria-pressed:bg-primary/10 aria-pressed:text-primary" title={name}><Folder size={12} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-left">{name}</span><span className="text-[10px] tabular-nums text-muted-foreground">{sources.length}</span></button>
    </div></ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Content aria-label={name + "分类菜单"} onCloseAutoFocus={event => { if (openingDialog.current) { event.preventDefault(); openingDialog.current = false; } }} className="z-[70] min-w-40 rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-xl">
      <ContextMenu.Label className="max-w-60 truncate px-2 py-1.5 text-xs text-muted-foreground">{name}</ContextMenu.Label>
      <ContextMenu.Separator className="my-1 h-px bg-border" />
      <ContextMenu.Item disabled={name === DEFAULT_VIDEO_CATEGORY} onSelect={() => { openingDialog.current = true; onDelete(); }} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-destructive outline-none data-[highlighted]:bg-destructive/10 data-[disabled]:cursor-default data-[disabled]:opacity-40"><Trash2 size={14} />删除分类</ContextMenu.Item>
      {name === DEFAULT_VIDEO_CATEGORY && <p className="px-2 py-1 text-[11px] text-muted-foreground">系统收纳区，保留此分类</p>}
    </ContextMenu.Content></ContextMenu.Portal>
    </ContextMenu.Root>
    <FolderContents open={open} id={id}>{sources.map(source => <CreatorRow key={source.id} source={source} selected={source.id === sourceId} disabled={disabled} onSelect={() => onCreator(source)} onMove={() => onMove(source)} />)}{!sources.length && <p className="px-6 pb-2 text-[10px] leading-5 text-muted-foreground">{dragging && !blocked ? "拖到这里" : "暂无博主"}</p>}</FolderContents>
  </div>;
}
function CreatorRow({ source, selected, disabled, onSelect, onMove }: { source: CreatorView; selected: boolean; disabled: boolean; onSelect: () => void; onMove: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({ id: source.id, data: { source }, disabled });
  return <div ref={setNodeRef} data-creator-id={source.id} className={cn("group flex min-w-0 items-center rounded-md hover:bg-accent/60", isDragging && "opacity-35", selected && "bg-primary/10 text-primary")}>
    <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} data-drag-source={source.id} aria-label={"拖动博主：" + source.name} title="拖动修改类型" className="grid h-10 w-6 shrink-0 touch-none place-items-center rounded text-muted-foreground/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><GripVertical size={12} /></button>
    <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={"查看博主：" + source.name} className="flex min-w-0 flex-1 items-center gap-1.5 py-2 text-xs" title={source.name}><CreatorAvatar source={source} small /><span className="min-w-0 flex-1 truncate text-left">{source.name}</span><PlatformIcon platform={source.type} /><span className="text-[10px] tabular-nums text-muted-foreground">{source.videoCount}</span></button>
    <button type="button" disabled={disabled} onClick={onMove} aria-label={"修改类型：" + source.name} title="选择其他类型" className="grid h-9 w-6 shrink-0 place-items-center rounded text-muted-foreground/60 hover:text-primary focus-visible:text-primary"><ArrowRightLeft size={11} /></button>
  </div>;
}
