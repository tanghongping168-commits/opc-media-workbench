"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Bookmark, Check, ChevronDown, Clock, ExternalLink, ImageIcon, Info, MessageCircle, Play, Plus, Radio, Search, Settings2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { xDesignDefaults, xMediaKinds, xPostKinds, type XDesignSettings, type XMediaKind, type XPostKind } from "@/contracts/x-design";
import { cn } from "@/lib/utils";
import "./x-dynamics-preview.css";

type Media = { id: string; kind: Exclude<XMediaKind, "text">; aspect?: "portrait"; art: "horizon" | "arch" | "orbit" };
type Sample = { id: string; kind: XPostKind; when: string; days: number; text: string; media: Media[]; quote?: string; thread?: string[] };
const samples: Sample[] = [
  { id: "sample-photo", kind: "original", when: "2 小时前 · 示例时间", days: 1, text: "记录一个观察：有用的信息值得慢下来读。把文字、图片和视频放在一起，回看时就不容易丢掉上下文。\n\n这是一条设计示例，不代表订阅账号的真实发言。", media: [{ id: "image-1", kind: "photo", art: "horizon" }, { id: "image-2", kind: "photo", art: "arch" }] },
  { id: "sample-quote", kind: "quote", when: "昨天 · 示例时间", days: 1, text: "分享一段想留住的内容，也记下自己当时的想法。引用的原文和视频都留在这条动态里。", quote: "好的阅读体验，应该让人看到完整的上下文。这是另一位作者的示例文字。", media: [{ id: "video-1", kind: "video", art: "horizon" }] },
  { id: "sample-mixed", kind: "original", when: "3 天前 · 示例时间", days: 3, text: "一段记录，两种视角。图片和竖屏视频可以同时出现在一条帖子中，不需要拆成两条。", media: [{ id: "mixed-photo", kind: "photo", art: "arch" }, { id: "mixed-video", kind: "video", art: "orbit", aspect: "portrait" }] },
  { id: "sample-text", kind: "original", when: "5 天前 · 示例时间", days: 5, text: "关于如何整理每天读到的内容，我想留下三个小习惯。\n\n第一，遇到有启发的观点先保留原文，避免只有一张失去上下文的截图。\n\n第二，用自己的话记下为什么收藏它。过一段时间再读，这一句说明往往比标签更有帮助。\n\n第三，把还没读完的内容放进稍后读。读过之后，再决定是否值得长期保留。\n\n这是可展开的长文示例，未来会优先展示平台返回的完整正文；暂时获取不到全文时会明确提示。", media: [], thread: ["补充一条：同一作者的连续帖子可以按顺序展开。", "这里只演示串帖的阅读方式，不代表已经获取该账号的完整讨论。"] },
  { id: "sample-gif", kind: "original", when: "12 天前 · 示例时间", days: 12, text: "让阅读留一点呼吸感。动图在点击后再播放，避免时间线里同时出现很多动画。", media: [{ id: "gif-1", kind: "gif", art: "orbit" }] },
  { id: "sample-reply", kind: "reply", when: "18 天前 · 示例时间", days: 18, text: "回复示例：我会把相关的资料链接整理到一起，方便之后继续读。", media: [] },
  { id: "sample-repost", kind: "repost", when: "35 天前 · 示例时间", days: 35, text: "转发示例：显示原作者、原始内容和转发关系，保持来源清楚。", media: [{ id: "repost-photo", kind: "photo", art: "arch" }] },
];
type LocalState = { saved?: boolean; later?: boolean; read?: boolean };
type Scope = "all" | "saved" | "later" | "read";

function Art({ kind, className }: { kind: Media["art"]; className?: string }) {
  return <div aria-hidden="true" className={cn("x-art x-art-" + kind, className)}><i /><b /><span /></div>;
}
function Avatar({ small = false, letter = "S" }: { small?: boolean; letter?: string }) {
  return <span className={cn("x-sample-avatar", small && "x-avatar-small")}>{letter}</span>;
}
function ChoiceGroup<T extends string>({ title, options, value, onChange }: { title: string; options: readonly { id: T; label: string }[]; value: T[]; onChange: (value: T[]) => void }) {
  return <fieldset className="space-y-3"><legend className="text-sm font-semibold">{title}</legend><div className="grid grid-cols-2 gap-x-2 gap-y-1">{options.map(option => <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={value.includes(option.id)} onChange={event => onChange(event.target.checked ? [...value, option.id] : value.filter(id => id !== option.id))} />{option.label}</label>)}</div></fieldset>;
}
function SettingsForm({ value, change, apply, reset, applied }: { value: XDesignSettings; change: (settings: XDesignSettings) => void; apply: () => void; reset: () => void; applied: XDesignSettings }) {
  const invalid = !value.postKinds.length || !value.mediaKinds.length;
  return <div className="x-settings-inner">
    <div className="flex items-center justify-between"><h2 className="text-base font-semibold">订阅设置</h2><span className="x-preview-badge">预览</span></div>
    <div className="my-6 flex min-w-0 items-center gap-3"><Avatar /><div className="min-w-0"><p className="truncate text-sm font-semibold">@{applied.account}</p><a className="mt-1 flex min-h-8 items-center gap-1 text-xs text-primary" href={"https://x.com/" + applied.account} target="_blank" rel="noreferrer">查看账号主页 <ExternalLink size={12} /></a></div></div>
    <div className="space-y-6">
      <ChoiceGroup title="发布类型" options={xPostKinds} value={value.postKinds} onChange={postKinds => change({ ...value, postKinds })} />
      <ChoiceGroup title="内容形式" options={xMediaKinds} value={value.mediaKinds} onChange={mediaKinds => change({ ...value, mediaKinds })} />
      <label className="field">时间范围<select value={value.days} onChange={event => change({ ...value, days: Number(event.target.value) })}><option value={7}>近 7 天</option><option value={30}>近 30 天</option><option value={90}>近 3 个月</option><option value={365}>近 1 年</option></select></label>
      <label className="field">更新频率<select value={value.interval} onChange={event => change({ ...value, interval: Number(event.target.value) })}><option value={30}>每 30 分钟</option><option value={60}>每小时</option><option value={360}>每 6 小时</option><option value={1440}>每天</option></select></label>
      <p className="flex gap-2 text-xs leading-6 text-muted-foreground"><Info size={15} className="mt-1 shrink-0" />组内任选其一，两组同时满足。混合媒体满足任一所选形式，一条动态只显示一次。</p>
      {invalid && <p role="alert" className="text-xs text-destructive">每组至少选择一项。</p>}
      <div className="space-y-2"><Button className="w-full" disabled={invalid} onClick={apply}>保存预览设置</Button><Button className="w-full text-xs" variant="ghost" onClick={reset}>恢复默认选择</Button></div>
      <p className="text-center text-[11px] leading-5 text-muted-foreground">仅本次预览有效，尚未连接 X。<br />更新频率与历史范围为接入后的设置示意。</p>
    </div>
  </div>;
}

export function XDynamicsPreview({ standalone = false }: { standalone?: boolean }) {
  const [settings, setSettings] = useState<XDesignSettings>(xDesignDefaults), [draft, setDraft] = useState<XDesignSettings>(xDesignDefaults);
  const [scope, setScope] = useState<Scope>("all"), [query, setQuery] = useState(""), [mediaFilter, setMediaFilter] = useState("all");
  const [states, setStates] = useState<Record<string, LocalState>>({}), [settingsOpen, setSettingsOpen] = useState(false), [addOpen, setAddOpen] = useState(false), [accountInput, setAccountInput] = useState("https://x.com/sunyuchentron"), [accountError, setAccountError] = useState("");
  const [media, setMedia] = useState<Media | null>(null), [opened, setOpened] = useState<string[]>([]), [threads, setThreads] = useState<string[]>([]);
  const kinds = (post: Sample): XMediaKind[] => post.media.length ? [...new Set(post.media.map(item => item.kind))] : ["text"];
  const permitted = samples.filter(post => settings.postKinds.includes(post.kind) && kinds(post).some(kind => settings.mediaKinds.includes(kind)) && post.days <= settings.days);
  const visible = permitted.filter(post => (scope === "all" || states[post.id]?.[scope]) && (mediaFilter === "all" || kinds(post).includes(mediaFilter as XMediaKind)) && (!query.trim() || (post.text + (post.quote || "")).includes(query.trim())));
  const update = (id: string, key: keyof LocalState) => setStates(current => ({ ...current, [id]: { ...current[id], [key]: !current[id]?.[key] } }));
  function apply() { setSettings({ ...draft, account: settings.account }); setSettingsOpen(false); toast.success("已应用预览筛选，尚未创建真实订阅"); }
  const form = <SettingsForm value={draft} change={setDraft} apply={apply} reset={() => setDraft({ ...xDesignDefaults, account: settings.account })} applied={settings} />;
  const scopes: { id: Scope; label: string; icon: typeof Radio }[] = [{ id: "all", label: "全部动态", icon: Radio }, { id: "saved", label: "收藏", icon: Bookmark }, { id: "later", label: "稍后读", icon: Clock }, { id: "read", label: "已读", icon: Check }];
  return <div className="x-design">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      {standalone ? <nav aria-label="内容类型" className="flex rounded-lg border bg-card p-1"><Link href="/feed?view=articles" className="reader-type-tab">文章</Link><Link href="/feed" className="reader-type-tab">视频</Link><span className="reader-type-tab bg-accent text-primary" aria-current="page">动态 <span className="x-preview-badge">预览</span></span></nav> : <div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="x-preview-badge">设计预览</span>先确认阅读与订阅体验</div>}
      <div className="flex items-center gap-2"><Button variant="outline" className="xl:hidden" onClick={() => setSettingsOpen(true)}><Settings2 size={15} />订阅设置</Button><Button onClick={() => { setAccountError(""); setAddOpen(true); }}><Plus size={15} />添加 X 账号</Button></div>
    </div>
    <div className="x-dynamics-grid">
      <aside className="x-feed-nav" aria-label="X 动态筛选"><h2 className="mb-4 px-3 text-lg font-semibold">X 动态</h2><div className="x-scope-list">{scopes.map(item => <button key={item.id} type="button" aria-pressed={scope === item.id} onClick={() => setScope(item.id)} className="x-scope"><item.icon size={17} /><span className="flex-1 text-left">{item.label}</span><span className="text-xs tabular-nums text-muted-foreground">{permitted.filter(post => item.id === "all" || states[post.id]?.[item.id]).length}</span></button>)}</div><div className="mt-6 border-t pt-5"><p className="mb-4 px-3 text-xs font-semibold text-muted-foreground">关注的账号</p><button className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-accent/40 px-3 py-2 text-left" onClick={() => { setScope("all"); setMediaFilter("all"); setQuery(""); }}><Avatar small /><span className="min-w-0"><span className="block truncate text-xs font-semibold">@{settings.account}</span><span className="mt-1 block text-[11px] text-muted-foreground">示例订阅 · 未连接</span></span></button></div><p className="mt-6 hidden px-3 text-[11px] leading-6 text-muted-foreground md:block">保留每条帖子的上下文，<br />也保留你自己的阅读节奏。</p></aside>
      <section className="min-w-0" aria-label="动态时间线"><div className="mb-5"><h1 className="text-2xl font-semibold tracking-tight">{scopes.find(item => item.id === scope)?.label === "全部动态" ? "关注的动态" : scopes.find(item => item.id === scope)?.label}<span className="ml-3 text-sm font-normal text-muted-foreground">{visible.length}</span></h1><p className="mt-2 text-sm text-muted-foreground">把文字、图片与视频放在一起。</p></div>
        <div role="note" className="x-sample-notice"><Info size={15} className="shrink-0" /><p>设计预览 · 下方均为示例内容，<strong className="font-medium">不是 @{settings.account} 的真实帖子。</strong></p></div>
        <div className="my-4 flex flex-wrap gap-2"><label className="relative min-w-40 flex-1"><Search size={15} className="absolute left-3 top-3.5 text-muted-foreground" /><input aria-label="搜索动态" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索动态内容…" className="h-11 w-full rounded-lg border bg-card pl-9 pr-3 text-sm outline-none focus:border-primary" /></label><div className="flex gap-1" role="group" aria-label="动态内容筛选">{[{ id: "all", label: "全部内容" }, { id: "photo", label: "含图片" }, { id: "video", label: "含视频" }].map(filter => <button key={filter.id} className="x-filter-chip" aria-pressed={mediaFilter === filter.id} onClick={() => setMediaFilter(filter.id)}>{filter.label}</button>)}</div></div>
        <div className="space-y-4">{visible.map(post => {
          const local = states[post.id] || {}, expanded = opened.includes(post.id), long = post.text.length > 180;
          return <article key={post.id} className="x-post" data-x-sample={post.id}>
            <div className="mb-3 flex items-center gap-2.5"><Avatar small /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-sm font-semibold">示例作者</span><span className="text-xs text-muted-foreground">@example</span><span className="x-kind-label">{xPostKinds.find(kind => kind.id === post.kind)?.label}</span></div><p className="mt-1 text-[11px] text-muted-foreground">{post.when}</p></div>{local.read && <span className="flex items-center gap-1 text-[11px] text-muted-foreground"><Check size={12} />已读</span>}</div>
            {post.kind === "reply" && <p className="mb-2 text-xs text-muted-foreground">回复给 @another · 示例关系</p>}
            <p className={cn("whitespace-pre-wrap text-sm leading-7", long && !expanded && "line-clamp-4")}>{post.text}</p>
            {long && <button className="mt-1 min-h-11 text-xs font-medium text-primary" aria-expanded={expanded} onClick={() => setOpened(current => expanded ? current.filter(id => id !== post.id) : [...current, post.id])}>{expanded ? "收起正文" : "展开全文"}</button>}
            {post.quote && <div className="mt-4 rounded-xl border bg-background/40 p-4"><div className="mb-2 flex items-center gap-2 text-xs"><Avatar small letter="A" /><span className="font-medium">另一位示例作者</span><span className="text-muted-foreground">@another</span></div><p className="text-sm leading-6">{post.quote}</p></div>}
            {!!post.media.length && <div className={cn("x-media-grid", post.media.length > 1 && "x-media-multiple")}>{post.media.map(item => <button key={item.id} className={cn("x-media-tile", item.aspect === "portrait" && "x-media-portrait")} aria-label={(item.kind === "photo" ? "放大图片示例" : item.kind === "video" ? "查看视频展示方式" : "查看动图展示方式") + "：" + item.id} onClick={() => setMedia(item)}><Art kind={item.art} />{item.kind !== "photo" && <span className="x-play-mark"><Play size={24} className="fill-current" /></span>}<span className="x-media-label">{item.kind === "photo" ? "图片示例" : item.kind === "gif" ? "GIF 示例" : item.aspect === "portrait" ? "竖屏视频示例" : "视频示例"}</span>{item.kind === "photo" && <ImageIcon className="absolute right-3 top-3 text-white/80" size={17} />}</button>)}</div>}
            {post.thread && <div className="mt-3 border-l-2 border-primary/30 pl-4"><button aria-expanded={threads.includes(post.id)} className="flex min-h-11 items-center gap-2 text-xs text-primary" onClick={() => setThreads(current => current.includes(post.id) ? current.filter(id => id !== post.id) : [...current, post.id])}><MessageCircle size={14} />{threads.includes(post.id) ? "收起串帖" : "展开后续 2 条串帖"}<ChevronDown size={13} /></button>{threads.includes(post.id) && post.thread.map((text, index) => <p key={text} className="py-3 text-sm leading-6"><span className="mr-2 text-xs text-muted-foreground">{index + 2}.</span>{text}</p>)}</div>}
            <div className="x-post-actions"><PostAction active={!!local.saved} onClick={() => update(post.id, "saved")} icon={<Bookmark size={15} />}>{local.saved ? "已收藏" : "收藏"}</PostAction><PostAction active={!!local.later} onClick={() => update(post.id, "later")} icon={<Clock size={15} />}>{local.later ? "稍后读已添加" : "稍后读"}</PostAction><PostAction active={!!local.read} onClick={() => update(post.id, "read")} icon={<Check size={15} />}>{local.read ? "已读" : "标为已读"}</PostAction><span className="ml-auto text-[10px] text-muted-foreground">示例 · 状态仅在预览中生效</span></div>
          </article>;
        })}</div>
        {!visible.length && <div className="rounded-xl border border-dashed p-9 text-center"><SlidersHorizontal className="mx-auto mb-4 text-muted-foreground" size={26} /><p className="text-sm font-medium">这里暂时没有符合条件的示例动态</p><p className="mt-2 text-xs leading-6 text-muted-foreground">试试切换内容形式、清空搜索，或在订阅设置中调整发布类型。</p><Button className="mt-4" variant="outline" onClick={() => { setScope("all"); setQuery(""); setMediaFilter("all"); setSettings(xDesignDefaults); setDraft(xDesignDefaults); }}>恢复默认预览</Button></div>}
        <p className="py-7 text-center text-xs text-muted-foreground">{visible.length ? "已展示本次筛选的全部示例" : ""} · 真实同步尚未接入</p>
      </section>
      <aside className="x-settings-panel" aria-label="X 订阅设置">{form}</aside>
    </div>
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md"><DialogHeader className="sr-only"><DialogTitle>调整 X 订阅设置</DialogTitle><DialogDescription>修改后应用到示例列表</DialogDescription></DialogHeader>{form}</DialogContent></Dialog>
    <Dialog open={addOpen} onOpenChange={setAddOpen}><DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>添加 X 账号 · 设计预览</DialogTitle><DialogDescription>粘贴账号主页，预览订阅入口。这里不会登录 X 或创建后台同步任务。</DialogDescription></DialogHeader><form className="space-y-5" onSubmit={event => { event.preventDefault(); const input = accountInput.trim(); const match = input.match(/^(?:https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/|@)?([A-Za-z0-9_]{1,15})\/?(?:\?[^#]*)?$/); if (!match || ["home", "explore", "search", "settings", "i"].includes(match[1].toLowerCase())) { setAccountError("请填写 X 账号主页，例如 https://x.com/sunyuchentron。"); return; } setSettings(current => ({ ...current, account: match[1] })); setDraft(current => ({ ...current, account: match[1] })); setAddOpen(false); toast.success("已切换预览账号，示例内容未变；尚未创建真实订阅"); }}><label className="field">X 账号主页<input value={accountInput} onChange={event => { setAccountInput(event.target.value); setAccountError(""); }} placeholder="https://x.com/sunyuchentron" required /></label>{accountError && <p role="alert" className="text-sm text-destructive">{accountError}</p>}<div className="rounded-xl border bg-muted/30 p-4 text-xs leading-6 text-muted-foreground"><p className="font-medium text-foreground">正式接入后的连接流程</p><p className="mt-2">添加账号 → 在本机连接自己的 X 登录状态 → 选择获取范围 → 同步。登录过期或需验证时保留已获取内容，完成验证后再继续。</p></div><div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setAddOpen(false)}>取消</Button><Button type="submit">预览这个账号</Button></div></form></DialogContent></Dialog>
    <Dialog open={!!media} onOpenChange={open => { if (!open) setMedia(null); }}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>{media?.kind === "photo" ? "图片展示" : media?.kind === "gif" ? "动图展示" : "视频展示"} · 设计预览</DialogTitle><DialogDescription>{media?.kind === "photo" ? "图片可在阅读动态时放大查看。以下是界面示意图。" : "这里只演示媒体布局，没有加载真实视频或动图。"}</DialogDescription></DialogHeader>{media && <div className={cn("x-media-dialog-art", media.aspect === "portrait" && "x-media-dialog-portrait")}><Art kind={media.art} />{media.kind !== "photo" && <span className="x-play-mark"><Play size={36} /></span>}</div>}{media?.kind !== "photo" && <p className="rounded-lg bg-muted/40 p-3 text-xs leading-6 text-muted-foreground">正式接入后，这里使用原生播放器，按返回的视频尺寸适配横竖屏，提供可用画质、倍速与全屏。</p>}</DialogContent></Dialog>
  </div>;
}
function PostAction({ children, active, onClick, icon }: { children: ReactNode; active: boolean; onClick: () => void; icon: ReactNode }) {
  return <button type="button" aria-pressed={active} onClick={onClick} className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-accent aria-pressed:text-primary">{icon}{children}</button>;
}
