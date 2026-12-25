"use client";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, ArrowUp, ArrowRightLeft, Folder, FolderOpen, Layers, Pencil, Search, Settings2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMotionPreference } from "@/components/providers";
import { DEFAULT_VIDEO_CATEGORY } from "@/contracts/video-categories";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import { CreatorAvatar, useCreators } from "./bilibili-settings";
import { PlatformIcon } from "./platform-icon";
import { NewVideoCategory, notifyCategoryChange, useVideoCategories } from "./video-category-picker";
import { DeleteVideoCategoryDialog } from "./delete-video-category-dialog";
import type { CreatorView } from "@/contracts/bilibili";
type ManagerProps = { members?: CreatorView[]; onChanged?: () => void | Promise<unknown>; contentLabel?: string };
type Operation = { action: "rename" | "merge" | "moveCreators"; name: string; target: string; sourceIds?: string[] };

export function CategoryManager({ inline = false, ...props }: { inline?: boolean } & ManagerProps) {
  const [open, setOpen] = useState(false);
  if (inline) return <CategoryManagerPanel {...props} />;
  return <>
    <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"><Settings2 size={14} />分类管理</button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-6xl">
        <DialogHeader className="border-b px-6 py-5 sm:px-8"><DialogTitle className="text-2xl tracking-tight">分类管理</DialogTitle><DialogDescription>整理你关注的人。新建、命名、合并分类，或一次移动多位博主。</DialogDescription></DialogHeader>
        <CategoryManagerPanel {...props} />
      </DialogContent>
    </Dialog>
  </>;
}
export function CategoryManagerPanel({ members: supplied, onChanged, contentLabel = "视频" }: ManagerProps = {}) {
  const categories = useVideoCategories(), fallback = useCreators(), { reduced } = useMotionPreference();
  const creators = supplied ? { creators: supplied, reload: async () => onChanged?.(), error: null } : fallback;
  const [selected, setSelected] = useState(DEFAULT_VIDEO_CATEGORY), [search, setSearch] = useState(""), [checked, setChecked] = useState<string[]>([]), [target, setTarget] = useState(DEFAULT_VIDEO_CATEGORY);
  const [operation, setOperation] = useState<Operation | null>(null), [pending, setPending] = useState(false), [error, setError] = useState("");
  const [deleteCategory, setDeleteCategory] = useState<string | null>(null);
  const list = categories.data ?? [{ id: null, name: DEFAULT_VIDEO_CATEGORY, isDefault: true }];
  const custom = list.filter(category => category.name !== DEFAULT_VIDEO_CATEGORY);
  const members = creators.creators.filter(source => source.folder === selected && (!search.trim() || source.name.toLowerCase().includes(search.trim().toLowerCase())));
  function choose(name: string) { setSelected(name); setChecked([]); setSearch(""); }
  function openOperation(action: Operation["action"]) { setError(""); setOperation({ action, name: selected, target: action === "rename" ? selected : action === "moveCreators" ? target : DEFAULT_VIDEO_CATEGORY, ...(action === "moveCreators" ? { sourceIds: checked } : {}) }); }
  async function run() {
    if (!operation || pending) return;
    setPending(true); setError("");
    try {
      await api("/api/video-categories/manage", operation.action === "rename" ? { action: "rename", name: operation.name, newName: operation.target } : operation.action === "moveCreators" ? { action: operation.action, sourceIds: operation.sourceIds, target: operation.target, confirmed: true } : { action: operation.action, name: operation.name, target: operation.target, confirmed: true });
      const destination = operation.target;
      notifyCategoryChange(operation.action === "moveCreators" ? undefined : { from: operation.name, to: destination });
      await Promise.all([categories.reload(), creators.reload()]);
      choose(destination); setOperation(null); toast.success("分类已更新");
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }
  async function reorder(index: number, offset: number) {
    if (pending || index + offset < 0 || index + offset >= custom.length) return;
    setPending(true);
    try {
      const names = custom.map(category => category.name); [names[index], names[index + offset]] = [names[index + offset], names[index]];
      await api("/api/video-categories/manage", { action: "reorder", names });
      await categories.reload(); notifyCategoryChange();
    } catch (error) { toast.error((error as Error).message); }
    finally { setPending(false); }
  }
  const title = operation?.action === "rename" ? "重命名分类" : operation?.action === "merge" ? "合并分类" : "确认移动博主？";
  return <div className="category-manager">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b px-5 py-5 sm:px-8">
      <div className="flex items-center gap-6"><div><span className="text-2xl font-semibold tabular-nums">{custom.length}</span><span className="ml-2 text-sm text-muted-foreground">自定义分类</span></div><div className="h-7 border-l" /><div><span className="text-2xl font-semibold tabular-nums">{creators.creators.length}</span><span className="ml-2 text-sm text-muted-foreground">位博主</span></div></div>
      <NewVideoCategory onCreated={choose} />
    </div>
    {(categories.error || creators.error) && <div role="alert" className="mx-5 mt-4 rounded-xl bg-destructive/5 p-4 text-sm text-destructive">{categories.error || creators.error}<button className="ml-2 underline" onClick={() => { categories.reload(); creators.reload(); }}>重试</button></div>}
    <div className="grid min-h-[420px] md:grid-cols-[260px_minmax(0,1fr)]">
      <div className="max-h-60 overflow-y-auto border-b bg-muted/20 p-3 md:max-h-[520px] md:border-b-0 md:border-r sm:p-4">
        <p className="mb-3 px-3 text-[11px] font-medium tracking-wider text-muted-foreground">我的分类</p>
        {list.map(category => {
          const index = custom.findIndex(item => item.name === category.name);
          return <div key={category.name} className={cn("group mb-1 flex items-center rounded-xl transition-colors", selected === category.name ? "bg-primary/10 text-primary" : "hover:bg-accent/60")}>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-3 text-left text-sm" aria-pressed={selected === category.name} onClick={() => choose(category.name)}><Folder size={16} className="shrink-0" /><span className="flex-1 truncate">{category.name}</span><span className="text-xs tabular-nums text-muted-foreground">{category.creatorCount ?? 0}</span></button>
            {!category.isDefault && <div className="flex shrink-0 pr-1"><button disabled={pending || index === 0} aria-label={"上移分类：" + category.name} title="上移" onClick={() => reorder(index, -1)} className="grid size-7 place-items-center rounded-md hover:bg-background disabled:opacity-20"><ArrowUp size={12} /></button><button disabled={pending || index === custom.length - 1} aria-label={"下移分类：" + category.name} title="下移" onClick={() => reorder(index, 1)} className="grid size-7 place-items-center rounded-md hover:bg-background disabled:opacity-20"><ArrowDown size={12} /></button></div>}
          </div>;
        })}
        <p className="mt-5 px-3 text-xs leading-6 text-muted-foreground">用箭头调整顺序，阅读器同步更新。未分类是固定收纳区。</p>
      </div>
      <div className="min-w-0 p-5 sm:p-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3"><div><h3 className="flex items-center gap-2 text-xl font-semibold"><FolderOpen size={22} className="text-primary" />{selected}</h3><p className="mt-2 text-xs text-muted-foreground">勾选博主可批量移动，内容与收藏会跟随博主。</p></div>{selected !== DEFAULT_VIDEO_CATEGORY && <div className="flex flex-wrap gap-1"><Button variant="ghost" size="sm" onClick={() => openOperation("rename")}><Pencil size={13} />重命名</Button><Button variant="ghost" size="sm" onClick={() => openOperation("merge")}><Layers size={13} />合并</Button><Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteCategory(selected)}><Trash2 size={13} />删除分类</Button></div>}</div>
        <label className="relative mb-4 block"><span className="sr-only">搜索分类中的博主</span><Search size={16} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" /><input className="category-search" placeholder="搜索这个分类中的博主…" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <AnimatePresence initial={false}><motion.div key={selected} initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .18 }}>
          {members.length > 0 ? <>
            <label className="mb-2 flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground"><input type="checkbox" checked={members.every(source => checked.includes(source.id))} onChange={event => setChecked(event.target.checked ? [...new Set([...checked, ...members.map(source => source.id)])] : checked.filter(id => !members.some(source => source.id === id)))} />选择当前列表 · {members.length} 位博主</label>
            <div className="max-h-72 space-y-2 overflow-y-auto">{members.map(source => <label key={source.id} className={cn("flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3.5 transition-colors", checked.includes(source.id) ? "border-primary/30 bg-primary/5" : "border-border/60 hover:bg-accent/30")}><input type="checkbox" aria-label={"选择博主：" + source.name} checked={checked.includes(source.id)} onChange={event => setChecked(event.target.checked ? [...checked, source.id] : checked.filter(id => id !== source.id))} /><CreatorAvatar source={source} small /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{source.name}</span><span className="mt-0.5 block text-xs text-muted-foreground">{source.videoCount} 条{contentLabel} · {source.status === "paused" ? "已暂停" : "持续更新"}</span></span><PlatformIcon platform={source.type} className="size-4" /></label>)}</div>
          </> : <div className="grid min-h-52 place-content-center rounded-2xl border border-dashed px-6 text-center"><FolderOpen size={34} className="mx-auto mb-3 text-muted-foreground/40" /><p className="text-sm font-medium">这个分类还没有博主</p><p className="mt-2 text-xs leading-6 text-muted-foreground">添加博主时选择此分类，或从其他分类移动过来。</p></div>}
        </motion.div></AnimatePresence>
        {!!checked.length && <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl bg-primary/5 p-3"><span className="text-xs font-medium">已选 {checked.length} 位</span><label className="field min-w-0 flex-1"><span className="sr-only">批量移动到分类</span><select value={target} onChange={event => setTarget(event.target.value)}>{list.map(category => <option key={category.name} value={category.name}>{category.name}</option>)}</select></label><Button size="sm" disabled={target === selected} onClick={() => openOperation("moveCreators")}><ArrowRightLeft size={14} />移动</Button></div>}
      </div>
    </div>
    <Dialog open={!!operation} onOpenChange={open => { if (!open && !pending) setOperation(null); }}><DialogContent showCloseButton={!pending} className="sm:max-w-md"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{operation?.action === "rename" ? "新的名称会同步到阅读器和该分类下的所有博主。" : operation?.action === "merge" ? `将「${operation.name}」中的博主归入目标分类，随后移除原分类。视频和收藏保留。` : `将选中的 ${operation?.sourceIds?.length ?? 0} 位博主移到目标分类。确认后生效。`}</DialogDescription></DialogHeader>
      {operation && <label className="field">{operation.action === "rename" ? "新分类名称" : "目标分类"}{operation.action === "rename" ? <input autoFocus value={operation.target} maxLength={80} onChange={event => setOperation({ ...operation, target: event.target.value })} /> : <select value={operation.target} onChange={event => setOperation({ ...operation, target: event.target.value })}>{list.filter(category => category.name !== operation.name).map(category => <option key={category.name} value={category.name}>{category.name}</option>)}</select>}</label>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setOperation(null)}>取消</Button><Button disabled={pending || !operation?.target.trim() || operation.target === operation.name} onClick={run}>{pending ? "保存中…" : "确认修改"}</Button></DialogFooter>
    </DialogContent></Dialog>
    {deleteCategory && <DeleteVideoCategoryDialog key={deleteCategory} name={deleteCategory} onClose={() => setDeleteCategory(null)} onDeleted={() => { choose(DEFAULT_VIDEO_CATEGORY); return Promise.all([categories.reload(), creators.reload()]); }} />}
  </div>;
}
