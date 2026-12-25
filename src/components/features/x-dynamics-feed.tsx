/* eslint-disable @next/next/no-img-element -- X media URLs are restricted to the platform CDN by the adapter. */
"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bookmark, Check, Clock, ExternalLink, ImageIcon, Info, Plus, Radio, RefreshCw, Search, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CreatorView } from "@/contracts/bilibili";
import { VideoSubscriptionTree } from "./video-subscription-tree";
import { xDesignDefaults, xMediaKinds, xPostKinds } from "@/contracts/x-design";
import { xKinds, xMatches, type XBody, type XFeed, type XMedia, type XPostView, type XSelections, type XSourceView } from "@/contracts/x";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import { postSelectionHref, readPostSelection } from "@/lib/post-reader-selection";
import { PlatformIcon } from "./platform-icon";
import { Status, useResource } from "./shared";
import "./x-dynamics-preview.css";
import "./x-dynamics-feed.css";

type Scope = "all" | "saved" | "later" | "read";
const scopes = [{ id: "all", label: "全部贴文", icon: Radio }, { id: "saved", label: "收藏", icon: Bookmark }, { id: "later", label: "稍后读", icon: Clock }, { id: "read", label: "已读", icon: Check }] as const;
const platformName = (platform?: string) => platform === "weibo" ? "微博" : "X";
const kindLabel = (kind: string, platform?: string) => platform === "weibo" && kind === "repost" ? "转发" : xPostKinds.find(item => item.id === kind)?.label;
function date(value: string | null) { return value ? new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "发布时间未返回"; }
function Avatar({ url, name }: { url: string | null; name: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return url && url !== failed ? <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(url)} className="size-9 shrink-0 rounded-full object-cover" /> : <span className="x-sample-avatar x-avatar-small">{name.slice(0, 1)}</span>;
}
function Settings({ source, save, pending }: { source: XSourceView; save: (value: XSelections) => Promise<void>; pending: boolean }) {
  const [draft, setDraft] = useState<XSelections>({ postKinds: source.postKinds, mediaKinds: source.mediaKinds, days: source.days, interval: source.interval });
  const invalid = !draft.postKinds.length || !draft.mediaKinds.length;
  return <div className="x-settings-inner">
    <h2 className="text-base font-semibold">订阅设置</h2>
    <div className="my-6 flex min-w-0 items-center gap-3"><Avatar url={source.avatarUrl} name={source.name} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{source.platform === "weibo" ? "UID " : "@"}{source.handle}</p><a className="mt-1 flex min-h-8 items-center gap-1 text-xs text-primary" href={source.url} target="_blank" rel="noreferrer">查看账号主页 <ExternalLink size={12} /></a></div></div>
    <div className="space-y-6">
      <fieldset><legend className="mb-2 text-sm font-semibold">发布类型</legend><div className="grid grid-cols-2">{xPostKinds.map(kind => <label key={kind.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={draft.postKinds.includes(kind.id)} onChange={e => setDraft({ ...draft, postKinds: e.target.checked ? [...draft.postKinds, kind.id] : draft.postKinds.filter(id => id !== kind.id) })} />{kindLabel(kind.id, source.platform)}</label>)}</div></fieldset>
      <fieldset><legend className="mb-2 text-sm font-semibold">内容形式</legend><div className="grid grid-cols-2">{xMediaKinds.map(kind => <label key={kind.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={draft.mediaKinds.includes(kind.id)} onChange={e => setDraft({ ...draft, mediaKinds: e.target.checked ? [...draft.mediaKinds, kind.id] : draft.mediaKinds.filter(id => id !== kind.id) })} />{kind.label}</label>)}</div></fieldset>
      <label className="field">时间范围<select value={draft.days} onChange={e => setDraft({ ...draft, days: Number(e.target.value) as XSelections["days"] })}><option value={7}>近 7 天</option><option value={30}>近 30 天</option><option value={90}>近 3 个月</option><option value={365}>近 1 年</option></select></label>
      <label className="field">更新频率<select value={draft.interval} onChange={e => setDraft({ ...draft, interval: Number(e.target.value) as XSelections["interval"] })}><option value={30}>每 30 分钟</option><option value={60}>每小时</option><option value={360}>每 6 小时</option><option value={1440}>每天</option></select></label>
      <p className="flex gap-2 text-xs leading-6 text-muted-foreground"><Info size={15} className="mt-1 shrink-0" />组内任选其一，两组同时满足。引用帖也按原帖媒体匹配，混合媒体只显示一次。</p>
      {invalid && <p role="alert" className="text-xs text-destructive">每组至少选择一项。</p>}
      <Button className="w-full" disabled={pending || invalid} onClick={() => void save(draft)}>{pending ? "正在保存并获取…" : "保存并获取"}</Button>
      <Button className="w-full" variant="ghost" disabled={pending} onClick={() => setDraft({ postKinds: xDesignDefaults.postKinds, mediaKinds: xDesignDefaults.mediaKinds, days: 30, interval: 60 })}>恢复默认选择</Button>
      <p className="text-[11px] leading-6 text-muted-foreground">{source.coverage !== "public_page" ? "使用本机登录状态，按所选时间范围分页获取。平台仍可能限制可返回的历史，调整范围保留已收藏内容。" : "当前只读取公开页面可见部分，无法据此获取完整历史。调整范围保留已收藏内容。"}</p>
    </div>
  </div>;
}
function XVideo({ media, originalUrl, itemId }: { media: XMedia; originalUrl: string; itemId: string }) {
  const video = useRef<HTMLVideoElement>(null), resume = useRef<{ time: number; playing: boolean } | null>(null);
  const [selected, setSelected] = useState(media.url || ""), [error, setError] = useState(false);
  const current = media.variants.find(variant => variant.url === selected) || media;
  const src = "/api/posts/media?" + new URLSearchParams({ itemId, mediaId: media.id, variant: String(Math.max(0, media.variants.findIndex(variant => variant.url === selected))) });
  return <div className="x-native-video"><video ref={video} className="x-live-video" controls playsInline preload="metadata" poster={media.poster ? (originalUrl.includes("weibo.com/") ? "/api/posts/image?" + new URLSearchParams({ itemId, mediaId: media.id, poster: "1" }) : media.poster) : undefined} src={src} aria-label={media.kind === "gif" ? "帖子动图" : "帖子视频"} onError={() => setError(true)} onLoadedMetadata={() => { if (resume.current && video.current) { video.current.currentTime = resume.current.time; if (resume.current.playing) void video.current.play().catch(() => {}); resume.current = null; } }} /><div className="flex items-center justify-between gap-3 px-1 py-2 text-[11px] text-muted-foreground"><span>{current.width && current.height ? `${current.width} × ${current.height}` : "原生播放器"}</span>{media.variants.length > 1 ? <label className="flex items-center gap-2">画质<select aria-label="视频画质" className="min-h-8 rounded border bg-card px-2" value={selected} onChange={e => { resume.current = { time: video.current?.currentTime || 0, playing: video.current ? !video.current.paused : false }; setError(false); setSelected(e.target.value); }}>{media.variants.map((variant, index) => <option key={variant.url} value={variant.url}>{variant.height ? `${variant.height}P` : "可用画质"}{index === 0 ? " · 最高" : ""}</option>)}</select></label> : <span>最高可用画质</span>}</div>{error && <p role="alert" className="text-xs leading-6 text-muted-foreground">视频地址暂时无法播放，可刷新贴文重新解析，或<a href={originalUrl} target="_blank" rel="noreferrer" className="text-primary">到原站观看</a>。</p>}</div>;
}
function MediaGrid({ media, url, enlarge, itemId }: { media: XMedia[]; url: string; enlarge: (item: XMedia) => void; itemId: string }) {
  if (!media.length) return null;
  const weibo = url.includes("weibo.com/");
  const image = (item: XMedia, poster = false) => weibo ? "/api/posts/image?" + new URLSearchParams({ itemId, mediaId: item.id, ...(poster ? { poster: "1" } : {}) }) : (poster ? item.poster : item.url) || "";
  return <div className={cn("x-media-grid x-live-media", media.length > 1 && "x-media-multiple", weibo && "weibo-media")} data-media-count={media.length}>{media.map(item => item.kind === "photo" ? <button key={item.id} className="x-live-photo" aria-label="放大贴文图片" onClick={() => enlarge({ ...item, url: image(item) })}><img src={image(item)} alt={item.alt} loading="lazy" referrerPolicy="no-referrer" /><ImageIcon size={16} className="absolute right-3 top-3 text-white drop-shadow" /></button> : item.url ? <XVideo key={item.id + item.url} media={item} originalUrl={url} itemId={itemId} /> : <a key={item.id} className="x-live-unavailable" href={url} target="_blank" rel="noreferrer">{item.poster && <img src={image(item, true)} alt="视频封面" loading="lazy" referrerPolicy="no-referrer" />}<span><ExternalLink size={18} />到原站观看视频</span><small>暂未取得可用播放地址</small></a>)}</div>;
}
function Body({ post, enlarge, itemId, initiallyExpanded = false }: { post: XBody; enlarge: (item: XMedia) => void; itemId: string; initiallyExpanded?: boolean }) {
  const [expanded, setExpanded] = useState(initiallyExpanded), long = post.text.length > 180;
  return <>
    <p className={cn("whitespace-pre-wrap break-words text-sm leading-7", long && !expanded && "line-clamp-4")}>{post.text || "这条帖子没有文字正文。"}</p>
    {long && <button className="min-h-11 text-xs font-medium text-primary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "收起正文" : "展开全文"}</button>}
    {!!post.links.length && <div className="x-post-links">{post.links.map((link, i) => <a key={link.url + i} href={link.url} target="_blank" rel="noreferrer">{link.label} <ExternalLink size={11} /></a>)}</div>}
    {post.truncated && <a href={post.url} target="_blank" rel="noreferrer" className="my-2 block text-xs text-primary">正文可能不完整，查看原帖全文 →</a>}
    <MediaGrid media={post.media} url={post.url} enlarge={enlarge} itemId={itemId} />
  </>;
}
function PostCard({ post, enlarge, update, pending, detail = false }: { post: XPostView; enlarge: (item: XMedia) => void; update: (post: XPostView, key: "saved" | "later" | "read") => Promise<void>; pending: boolean; detail?: boolean }) {
  return <article className="x-post" data-x-post={post.postId}>
    <div className="mb-3 flex items-center gap-2.5"><Avatar url={post.avatarUrl} name={post.author} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><a className="text-sm font-semibold hover:underline" href={post.platform === "weibo" ? "https://weibo.com/u/" + post.handle : "https://x.com/" + post.handle} target="_blank" rel="noreferrer">{post.author}</a><span className="text-xs text-muted-foreground">{post.platform === "weibo" ? "微博 · " : "@"}{post.platform === "weibo" ? "" : post.handle}</span><span className="x-kind-label">{kindLabel(post.kind, post.platform)}</span>{post.pinned && <span className="x-kind-label">置顶</span>}</div><a className="mt-1 block text-[11px] text-muted-foreground hover:underline" href={post.url} target="_blank" rel="noreferrer">{date(post.publishedAt)}</a></div>{post.read && <Check size={15} className="text-muted-foreground" aria-label="已读" />}</div>
    <Body post={post} enlarge={enlarge} itemId={post.id} initiallyExpanded={detail} />
    {post.quote && <div className="x-quote mt-4 rounded-xl border bg-background/40 p-4"><a className="mb-3 flex flex-wrap items-center gap-2 text-xs hover:underline" href={post.quote.url} target="_blank" rel="noreferrer"><Avatar url={post.quote.avatarUrl} name={post.quote.author} /><span className="font-medium">{post.quote.author}</span><span className="text-muted-foreground">{post.platform === "weibo" ? "转发原文" : "@" + post.quote.handle}</span><ExternalLink size={12} /></a><Body post={post.quote} enlarge={enlarge} itemId={post.id} /></div>}
    {post.kind === "quote" && !post.quote && <p className="mt-3 text-xs text-muted-foreground">引用原帖暂不可用，查看原帖获取上下文。</p>}
    {post.platform === "weibo" && post.stats && <div className="post-engagement" aria-label="原帖互动数据"><span>转发 {post.stats.reposts.toLocaleString()}</span><span>评论 {post.stats.comments.toLocaleString()}</span><span>赞 {post.stats.likes.toLocaleString()}</span></div>}
    <div className="x-post-actions">{[{ key: "saved", label: post.saved ? "已收藏" : "收藏", icon: Bookmark }, { key: "later", label: post.later ? "稍后读已添加" : "稍后读", icon: Clock }, { key: "read", label: post.read ? "已读" : "标为已读", icon: Check }].map(action => <button key={action.key} disabled={pending} aria-pressed={post[action.key as "saved" | "later" | "read"]} className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-accent aria-pressed:text-primary disabled:opacity-50" onClick={() => void update(post, action.key as "saved" | "later" | "read")}><action.icon size={15} />{action.label}</button>)}<a className="ml-auto flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:text-primary" href={post.url} target="_blank" rel="noreferrer">在{platformName(post.platform)}打开 <ExternalLink size={13} /></a></div>
  </article>;
}

export function PostDetail({ post, change }: { post: XPostView; change: (patch: object) => Promise<void> }) {
  const [media, setMedia] = useState<XMedia | null>(null);
  const [pending, setPending] = useState(false);
  async function update(item: XPostView, key: "saved" | "later" | "read") {
    setPending(true);
    try {
      await change(key === "read" ? { readState: item.read ? "unread" : "read" } : { [key]: !item[key] });
    } catch (error) {
      toast.error((error as Error).message);
    } finally { setPending(false); }
  }
  return <section className="x-live-reader mx-auto max-w-3xl" aria-label="贴文详情">
    <PostCard post={post} enlarge={setMedia} update={update} pending={pending} detail />
    <Dialog open={!!media} onOpenChange={open => { if (!open) setMedia(null); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader><DialogTitle>贴文图片</DialogTitle><DialogDescription>来自原帖的图片</DialogDescription></DialogHeader>
        {media?.url && <img src={media.url} alt={media.alt} referrerPolicy="no-referrer" className="mx-auto max-h-[75dvh] max-w-full rounded-lg object-contain" />}
      </DialogContent>
    </Dialog>
  </section>;
}

const postPlatforms = [{ id: "x", label: "X" }, { id: "weibo", label: "微博" }] as const;
const allSelection = { sourceId: "", folder: "", platform: "all" };
export function XDynamicsFeed() {
  const router = useRouter(), params = useSearchParams();
  const selection = readPostSelection(params);
  const replaceSelection = useCallback((value: typeof allSelection) => {
    router.replace(postSelectionHref(window.location.search, value), { scroll: false });
  }, [router]);
  const resource = useResource<XFeed>("/api/posts");
  const [scope, setScope] = useState<Scope>("all"), [query, setQuery] = useState(""), [filter, setFilter] = useState("all");
  const [addOpen, setAddOpen] = useState(false), [settingsOpen, setSettingsOpen] = useState(false), [accountInput, setAccountInput] = useState(""), [pending, setPending] = useState(false), [pendingItem, setPendingItem] = useState(""), [media, setMedia] = useState<XMedia | null>(null);
  const [connectOpen, setConnectOpen] = useState(false), [cookieInput, setCookieInput] = useState(""), [connectionError, setConnectionError] = useState("");
  const sources = resource.data?.sources || [], posts = resource.data?.posts || [];
  const source = sources.find(item => item.id === selection.sourceId);
  const selectedSources = sources.filter(item => (!selection.sourceId || item.id === selection.sourceId) && (!selection.folder || item.folder === selection.folder) && (selection.platform === "all" || (item.platform || "x") === selection.platform));
  const sourcePosts = posts.filter(post => selectedSources.some(source => post.sourceIds.includes(source.id)));
  const permitted = sourcePosts.filter(post => selectedSources.some(source => post.sourceIds.includes(source.id) && xMatches(post, source)));
  const pool = scope === "saved" ? sourcePosts.filter(post => post.saved) : permitted;
  const visible = pool.filter(post => (scope === "all" || post[scope]) && (filter === "all" || xKinds(post).includes(filter as "photo" | "video")) && (!query.trim() || (post.text + (post.quote?.text || "") + post.author).toLowerCase().includes(query.trim().toLowerCase())));
  const creators: CreatorView[] = sources.map(source => ({ id: source.id, type: source.platform || "x", name: source.name, url: source.url, folder: source.folder || "未分类", status: source.status, health: source.health || "ready", intervalMin: source.interval, historyDays: source.days, lastSuccessAt: source.lastSuccessAt, lastError: source.lastError, nextCheckAt: "", cursor: null, avatarUrl: source.avatarUrl, videoCount: source.postCount, activeJob: null }));
  const reload = resource.reload, historyPending = sources.some(source => source.historyPending);
  useEffect(() => {
    const changed = () => { void reload(); };
    const renamed = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; to: string }>).detail;
      const before = readPostSelection(new URLSearchParams(window.location.search));
      if (detail && before.folder === detail.from) replaceSelection({ ...before, folder: detail.to });
    };
    window.addEventListener("opc:categories-updated", changed);
    window.addEventListener("opc:category-change", renamed);
    const timer = historyPending ? window.setInterval(changed, 15_000) : undefined;
    return () => { window.removeEventListener("opc:categories-updated", changed); window.removeEventListener("opc:category-change", renamed); if (timer) clearInterval(timer); };
  }, [reload, historyPending, replaceSelection]);
  function choose(value: typeof allSelection) { replaceSelection(value); setScope("all"); setQuery(""); setFilter("all"); }
  async function refresh() {
    const targets = source ? [source] : selectedSources.filter(source => source.status === "active");
    setPending(true);
    let discovered = 0;
    try {
      for (const target of targets) {
        try { const result = await api<{ discovered: number }>("/api/posts/subscriptions/" + target.id + "/sync", {}); discovered += result.discovered; }
        catch (error) { toast.error(target.name + "：" + (error as Error).message); }
      }
      if (discovered) toast.success(`本批读取 ${discovered} 条贴文`);
    } finally { await resource.reload(); setPending(false); }
  }
  async function save(value: XSelections) {
    if (!source) return;
    setPending(true);
    try {
      await api("/api/posts/subscriptions/" + source.id, value, "PATCH"); setSettingsOpen(false);
      try { await api("/api/posts/subscriptions/" + source.id + "/sync", {}); toast.success("订阅范围已保存，贴文已更新"); }
      catch (error) { toast.error("设置已保存：" + (error as Error).message); }
    } catch (error) { toast.error((error as Error).message); }
    finally { await resource.reload(); setPending(false); }
  }
  async function update(post: XPostView, key: "saved" | "later" | "read") {
    setPendingItem(post.id);
    try { await api("/api/items/" + post.id + "/state", key === "read" ? { readState: post.read ? "unread" : "read" } : { [key]: !post[key] }, "PATCH"); await resource.reload(); }
    catch (error) { toast.error((error as Error).message); }
    finally { setPendingItem(""); }
  }
  async function connect(local = false) {
    setPending(true); setConnectionError("");
    try {
      let value: Record<string, unknown> = { fromLocalFile: true };
      if (!local) {
        if (cookieInput.trim().startsWith("{")) value = JSON.parse(cookieInput);
        else value = Object.fromEntries(cookieInput.split(";").map(part => { const at = part.indexOf("="); return at > 0 ? [part.slice(0, at).trim(), part.slice(at + 1).trim()] : []; }).filter(parts => parts.length === 2));
      }
      await api("/api/weibo/connection", value); setCookieInput(""); setConnectOpen(false); toast.success("微博 Cookie 已保存在本机，正在验证读取");
      const targets = sources.filter(source => source.platform === "weibo" && source.status === "active");
      for (const target of targets) {
        try { await api("/api/posts/subscriptions/" + target.id + "/sync", {}); toast.success(target.name + "：微博贴文已更新"); }
        catch (error) { toast.error((error as Error).message); }
      }
      await resource.reload();
    } catch (error) { setConnectionError((error as Error).message); }
    finally { setPending(false); }
  }
  const title = source?.name || selection.folder || postPlatforms.find(platform => platform.id === selection.platform)?.label || "关注贴文";
  const form = source ? <Settings key={source.id + JSON.stringify([source.postKinds, source.mediaKinds, source.days, source.interval])} source={source} save={save} pending={pending} /> : null;
  return <div className="x-design x-live-reader">
    <Status loading={resource.loading && !resource.data} error={resource.error} retry={resource.reload} />
    <div className="post-source-toolbar">
      <div role="group" aria-label="贴文平台" className="post-platform-switch">
        {[{ id: "all", label: "全部平台" }, ...postPlatforms].map(platform => <button key={platform.id} type="button" aria-pressed={selection.platform === platform.id} onClick={() => choose({ sourceId: "", folder: "", platform: platform.id })}>{platform.id !== "all" && <PlatformIcon platform={platform.id} />}<span>{platform.label}</span><span className="post-platform-count">{posts.filter(post => platform.id === "all" || post.platform === platform.id).length}</span></button>)}
      </div>
      <label className="post-account-picker"><span>账号</span><select aria-label="选择贴文账号" value={selection.sourceId} onChange={event => { const account = sources.find(source => source.id === event.target.value); choose({ sourceId: account?.id || "", folder: "", platform: account?.platform || selection.platform }); }}><option value="">{selection.platform === "all" ? "全部已关注账号" : platformName(selection.platform) + " · 全部账号"}</option>{sources.filter(source => selection.platform === "all" || source.platform === selection.platform).map(source => <option key={source.id} value={source.id}>{source.name} · {source.postCount} 条</option>)}</select></label>
    </div>
    <div className="x-dynamics-grid">
      <aside className="x-feed-nav" aria-label="贴文分类"><h2 className="mb-4 px-3 text-lg font-semibold">贴文</h2>
        <div className="x-scope-list">{scopes.map(item => <button key={item.id} className="x-scope" aria-pressed={scope === item.id} onClick={() => { setScope(item.id); if (item.id === "all") choose(allSelection); }}><item.icon size={17} /><span className="flex-1 text-left">{item.label}</span><span className="text-xs tabular-nums text-muted-foreground">{item.id === "saved" ? sourcePosts.filter(post => post.saved).length : permitted.filter(post => item.id === "all" || post[item.id]).length}</span></button>)}</div>
        <div className="post-category-tree"><VideoSubscriptionTree creators={creators} selection={selection} onSelect={choose} onChanged={resource.reload} platforms={postPlatforms} contentLabel="贴文" /></div>
      </aside>
      <section className="x-timeline min-w-0" aria-label="贴文时间线">
        <div className="x-timeline-heading mb-5"><div><h1 className="text-2xl font-semibold tracking-tight">{scope === "all" ? title : scopes.find(item => item.id === scope)?.label}<span className="ml-3 text-sm font-normal text-muted-foreground">{visible.length}</span></h1><p className="mt-2 text-sm text-muted-foreground">{source ? platformName(source.platform) + " · " + (source.platform === "weibo" ? "UID " : "@") + source.handle : "X 与微博 · 保留正文、媒体和转发上下文"}</p></div><div className="x-feed-controls flex flex-wrap gap-2">{source && <Button variant="outline" onClick={() => setSettingsOpen(true)} aria-label="订阅设置"><Settings2 size={15} /></Button>}<Button variant="outline" disabled={pending || !selectedSources.length} onClick={() => void refresh()} aria-label="获取最新贴文"><RefreshCw size={16} className={cn(pending && "animate-spin")} /></Button><Button disabled={pending} onClick={() => setAddOpen(true)}><Plus size={15} />添加账号</Button></div></div>
        {source && <><div role="note" className="x-sample-notice"><Info size={14} className="shrink-0" /><p>{source.lastSuccessAt ? `${source.coverage === "public_page" ? "公开页部分内容" : source.historyPending ? "正在分批获取历史" : "本轮范围读取结束"} · 本批返回 ${source.rawCount} 条，范围内 ${source.matchedCount} 条` : "等待首次获取"}</p></div>{source.lastSuccessAt && <p className="mt-2 text-[11px] text-muted-foreground">更新于 {date(source.lastSuccessAt)}</p>}</>}
        {selectedSources.filter(source => source.lastError).map(source => <div role="alert" key={source.id} className="mx-6 mt-3 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs leading-6"><strong>{source.name}</strong><p>{source.lastError}</p>{source.platform === "weibo" && <Button variant="outline" size="sm" className="mt-2" onClick={() => setConnectOpen(true)}>连接微博</Button>}</div>)}
        <div className="my-4 flex flex-wrap gap-2"><label className="relative min-w-40 flex-1"><Search size={15} className="absolute left-3 top-3.5 text-muted-foreground" /><input aria-label="搜索贴文" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索正文或转发内容…" className="h-11 w-full rounded-lg border bg-card pl-9 pr-3 text-sm outline-none focus:border-primary" /></label><div className="flex gap-1" role="group" aria-label="贴文内容筛选">{[{ id: "all", label: "全部内容" }, { id: "photo", label: "含图片" }, { id: "video", label: "含视频" }].map(item => <button key={item.id} className="x-filter-chip" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}</div></div>
        <div className="space-y-4">{visible.map(post => <PostCard key={post.id} post={post} enlarge={setMedia} update={update} pending={pendingItem === post.id} />)}</div>
        {!resource.loading && !visible.length && <div className="m-6 rounded-xl border border-dashed p-9 text-center"><p className="text-sm">这里暂时没有符合条件的贴文</p><p className="mt-2 text-xs leading-6 text-muted-foreground">检查上方获取提示，或切换账号、分类与阅读筛选。</p><Button variant="outline" className="mt-4" onClick={() => { setScope("all"); setFilter("all"); setQuery(""); }}>清空阅读筛选</Button></div>}
        <p className="py-7 text-center text-xs text-muted-foreground">仅展示已获取内容 · 最多显示最近 1000 条 · 收藏长期保留</p>
      </section>
      <aside className="x-settings-panel x-account-summary" aria-label="账号与订阅范围">{source ? <><div className="x-account-heading"><Avatar url={source.avatarUrl} name={source.name} /><h2>{source.name}</h2><p>{platformName(source.platform)} · {source.postCount} 条已获取</p><a href={source.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />查看原站主页</a></div><div className="x-range-summary"><h3>订阅范围</h3><div>{source.postKinds.map(id => <span key={id}>{kindLabel(id, source.platform)}</span>)}</div><div>{source.mediaKinds.map(id => <span key={id}>{xMediaKinds.find(kind => kind.id === id)?.label}</span>)}</div><p>近 {source.days} 天 · 每 {source.interval} 分钟</p><Button variant="outline" className="w-full" onClick={() => setSettingsOpen(true)}><Settings2 size={15} />调整订阅范围</Button></div><p className="x-coverage-note"><Info size={15} />{source.historyPending ? "正在分批补充所选范围的历史，每批自动保存。" : "获取范围以平台实际返回为准，无法保证全部历史。"}</p></> : <div className="x-account-heading"><h2>你的贴文阅读器</h2><p className="mt-3 leading-7">从左侧选择账号查看获取范围，按分类阅读不同平台的内容。</p><div className="x-range-summary"><h3>已关注账号</h3>{sources.map(source => <button key={source.id} className="flex w-full items-center gap-3 py-3 text-left" onClick={() => choose({ sourceId: source.id, platform: source.platform || "x", folder: "" })}><Avatar url={source.avatarUrl} name={source.name} /><span className="min-w-0 flex-1 truncate text-xs">{source.name}<small className="mt-1 block text-muted-foreground">{platformName(source.platform)} · {source.postCount} 条</small></span></button>)}</div></div>}<Button variant="outline" className="mt-5 w-full" onClick={() => setConnectOpen(true)}>连接微博</Button></aside>
    </div>
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent className="x-reader-dialog max-h-[90dvh] overflow-y-auto sm:max-w-md"><DialogHeader className="sr-only"><DialogTitle>调整贴文订阅设置</DialogTitle><DialogDescription>保存范围并获取贴文</DialogDescription></DialogHeader>{form}</DialogContent></Dialog>
    <Dialog open={addOpen} onOpenChange={open => { if (!pending) setAddOpen(open); }}><DialogContent className="x-reader-dialog sm:max-w-lg"><DialogHeader><DialogTitle>添加贴文账号</DialogTitle><DialogDescription>支持 X 与微博主页。默认近 30 天；微博获取原创与转发，X 获取原创与引用。</DialogDescription></DialogHeader><form className="space-y-5" onSubmit={async e => {
      e.preventDefault(); setPending(true);
      try { const result = await api<{ sourceId: string; matched: number; discovered: number; loginRequired?: boolean }>("/api/posts/subscriptions", { url: accountInput, ...(/weibo\.com\//i.test(accountInput) ? { postKinds: ["original", "repost"] } : {}) }); choose({ sourceId: result.sourceId, folder: "", platform: /weibo\.com\//i.test(accountInput) ? "weibo" : "x" }); setAddOpen(false); setScope("all"); toast.success(result.loginRequired ? "微博账号已添加，请连接微博后获取贴文" : `本批读取 ${result.discovered} 条，范围内 ${result.matched} 条`); await resource.reload(); if (result.loginRequired) setConnectOpen(true); }
      catch (error) { toast.error((error as Error).message); }
      finally { setPending(false); }
    }}><label className="field">账号主页<input required value={accountInput} disabled={pending} onChange={e => setAccountInput(e.target.value)} placeholder="https://weibo.com/u/2645036510 或 X 主页" /></label><div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={pending} onClick={() => setAddOpen(false)}>取消</Button><Button type="submit" disabled={pending}>{pending ? "正在获取…" : "添加并获取"}</Button></div></form></DialogContent></Dialog>
    <Dialog open={connectOpen} onOpenChange={open => { if (!pending) { setConnectOpen(open); if (!open) { setCookieInput(""); setConnectionError(""); } } }}><DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>连接微博</DialogTitle><DialogDescription>Cookie 只保存在本机项目目录，必填 SUB，可附带 SUBP、XSRF-TOKEN。导入后将验证能否读取已关注账号。</DialogDescription></DialogHeader><label className="field">微博 Cookie<textarea rows={5} value={cookieInput} autoComplete="off" spellCheck={false} onChange={e => setCookieInput(e.target.value)} placeholder={'SUB=…; SUBP=… 或 {"SUB":"…"}'} /></label>{connectionError && <p role="alert" className="text-sm text-destructive">{connectionError}</p>}<div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={pending} onClick={() => void connect(true)}>导入本机 Cookie 文件</Button><Button disabled={pending || !cookieInput.trim()} onClick={() => void connect()}>{pending ? "正在连接…" : "保存并验证"}</Button></div></DialogContent></Dialog>
    <Dialog open={!!media} onOpenChange={open => { if (!open) setMedia(null); }}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl"><DialogHeader><DialogTitle>贴文图片</DialogTitle><DialogDescription>来自原帖的图片</DialogDescription></DialogHeader>{media?.url && <img src={media.url} alt={media.alt} referrerPolicy="no-referrer" className="mx-auto max-h-[75dvh] max-w-full rounded-lg object-contain" />}</DialogContent></Dialog>
  </div>;
}
