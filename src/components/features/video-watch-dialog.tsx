/* eslint-disable @next/next/no-img-element -- Bilibili images are validated CDN addresses. */
"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Clock, ExternalLink, Heart, ListVideo, LoaderCircle, Play, RotateCcw, ThumbsUp, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NativeVideoPlayer, prefetchPlayback } from "./native-video-player";
import { Action } from "./shared";
import { KeepInLibrary } from "./add-excerpt";
import type { VideoView } from "@/contracts/bilibili";
import type { CommentPage, WatchComment, WatchVideo } from "@/contracts/watch";
import { YoutubePlayer } from "./youtube-player";
import { VideoTranscript } from "./video-transcript";

function count(n?: number | null) { return n == null ? "" : n >= 10000 ? (n / 10000).toFixed(1) + "万" : n.toLocaleString("zh-CN"); }
function duration(n?: number | null) { return n == null ? "" : Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0"); }
function date(value: string | number | null) { return value ? new Date(typeof value === "number" ? value * 1000 : value).toLocaleDateString("zh-CN") : ""; }
function useWatch<T>(path: string | null) {
  const [retry, setRetry] = useState(0), [state, setState] = useState<{ path: string; retry: number; data?: T; error?: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    fetch(path, { signal: abort.signal }).then(async response => {
      const result = await response.json(); if (!response.ok) throw new Error(result.error?.message || "加载失败，请重试。");
      if (!abort.signal.aborted) setState({ path, retry, data: result });
    }).catch(error => { if (!abort.signal.aborted) setState({ path, retry, error: error.message }); });
    return () => abort.abort();
  }, [path, retry]);
  const current = state?.path === path && state.retry === retry ? state : null;
  return { data: current?.data, error: current?.error, loading: !!path && !current, reload: () => setRetry(n => n + 1) };
}
function Loading() { return <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-[var(--watch-muted)]"><LoaderCircle size={18} className="animate-spin" />正在加载…</div>; }
function Failed({ message, retry }: { message: string; retry: () => void }) { return <div role="alert" className="space-y-4 px-6 py-12 text-center text-sm text-[var(--watch-muted)]"><p>{message}</p><button onClick={retry} className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-4"><RotateCcw size={14} />重新加载</button></div>; }
function VideoRow({ item, current, select }: { item: WatchVideo; current: string; select: (video: WatchVideo) => void }) {
  return <button aria-label={"切换视频：" + item.title} aria-current={current === item.externalId ? "true" : undefined} className="watch-related-row" onClick={() => select(item)} onMouseEnter={() => prefetchPlayback(item.id)} onFocus={() => prefetchPlayback(item.id)}>
    <span className="watch-related-cover">{item.coverUrl ? <img src={item.coverUrl} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <Play size={24} />}<span>{duration(item.metrics?.duration)}</span>{current === item.externalId && <i>正在播放</i>}</span>
    <span className="flex min-w-0 flex-col gap-2 self-stretch py-1"><span className="line-clamp-2 text-left text-sm leading-6">{item.title}</span><span className="mt-auto line-clamp-1 text-left text-xs text-[var(--watch-muted)]">{item.author}</span><span className="flex gap-3 text-xs text-[var(--watch-muted)]"><span>▷ {count(item.metrics?.views)}</span>{item.replies != null && <span>评论 {count(item.replies)}</span>}</span></span>
  </button>;
}
function Comment({ item }: { item: WatchComment }) {
  return <article className="watch-comment"><div className="watch-avatar size-9">{item.avatar ? <img src={item.avatar} alt="" referrerPolicy="no-referrer" /> : item.author.slice(0, 1)}</div><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-xs text-[var(--watch-muted)]">{item.author}{item.pinned && <span className="rounded border px-1 text-[var(--watch-accent)]">置顶</span>}</p><p className="my-2 whitespace-pre-wrap break-words text-sm leading-6">{item.message}</p><p className="flex gap-4 text-xs text-[var(--watch-muted)]"><time>{date(item.at)}</time><span className="inline-flex items-center gap-1"><ThumbsUp size={12} />{count(item.likes)}</span></p>{item.children.length > 0 && <div className="mt-3 space-y-2 rounded-lg bg-black/[.035] p-3 text-xs leading-5">{item.children.map(child => <p key={child.id}><span className="text-[var(--watch-accent)]">{child.author}：</span>{child.message}</p>)}{item.childCount > item.children.length && <p className="text-[var(--watch-muted)]">共 {item.childCount} 条回复，可在 B站查看完整讨论</p>}</div>}</div></article>;
}
function Comments({ id, originalUrl, onTotal }: { id: string; originalUrl: string; onTotal: (total: number) => void }) {
  const [sort, setSort] = useState("hot");
  return <><div className="flex items-center justify-between gap-2 px-5 py-3"><div className="flex gap-1">{[["hot", "最热"], ["latest", "最新"]].map(([value, label]) => <button key={value} aria-pressed={sort === value} className={"min-h-10 rounded-md px-3 text-xs " + (sort === value ? "bg-blue-50 text-[var(--watch-accent)]" : "text-[var(--watch-muted)]")} onClick={() => setSort(value)}>{label}</button>)}</div><a href={originalUrl} target="_blank" rel="noreferrer" className="text-xs text-[var(--watch-muted)]">在 B站参与讨论 ↗</a></div><CommentList key={id + sort} id={id} sort={sort} onTotal={onTotal} /></>;
}
function CommentList({ id, sort, onTotal }: { id: string; sort: string; onTotal: (total: number) => void }) {
  const [cursor, setCursor] = useState("0"), [previous, setPrevious] = useState<WatchComment[]>([]);
  const resource = useWatch<CommentPage>("/api/videos/" + id + "/watch?kind=comments&cursor=" + cursor + "&sort=" + sort);
  useEffect(() => { if (resource.data) onTotal(resource.data.total); }, [resource.data, onTotal]);
  const comments = [...new Map([...previous, ...(resource.data?.items || [])].map(item => [item.id, item])).values()];
  return <><p className="px-5 pb-1 text-xs text-[var(--watch-muted)]">{resource.data ? count(resource.data.total) + " 条评论 · B站公开数据" : "B站评论"}</p>{resource.data?.notice && <p className="mx-5 my-3 rounded-lg bg-blue-50 p-3 text-xs leading-5 text-[var(--watch-accent)]">{resource.data.notice}</p>}{comments.map(item => <Comment key={item.id} item={item} />)}{resource.loading && <Loading />}{resource.error && <Failed message={resource.error} retry={resource.reload} />}{!resource.loading && !resource.error && !comments.length && <p className="p-8 text-center text-sm text-[var(--watch-muted)]">暂无可展示的评论</p>}{resource.data?.hasMore && resource.data.nextCursor && <button className="mx-auto my-6 flex min-h-11 items-center rounded-lg border px-5 text-sm" onClick={() => { setPrevious(comments); setCursor(resource.data!.nextCursor!); }}>加载更多评论</button>}</>;
}
export function VideoWatchDialog({ item, close, change, playlist = [], initialTime, transcriptVersion }: { item: VideoView | null; close: () => void; change: (item: VideoView, patch: object) => Promise<void>; playlist?: VideoView[]; initialTime?: number; transcriptVersion?: string }) {
  return <Dialog open={!!item} onOpenChange={open => { if (!open) close(); }}><DialogContent showCloseButton={false} className="watch-dialog">{item && <WatchSession key={item.id} original={item} close={close} change={change} playlist={playlist} initialTime={initialTime} transcriptVersion={transcriptVersion} />}</DialogContent></Dialog>;
}
function WatchSession({ original, close, change, playlist, initialTime, transcriptVersion }: { original: WatchVideo; close: () => void; change: (item: VideoView, patch: object) => Promise<void>; playlist: VideoView[]; initialTime?: number; transcriptVersion?: string }) {
  const [selected, setSelected] = useState<WatchVideo | null>(null), [history, setHistory] = useState<WatchVideo[]>([original]), [portrait, setPortrait] = useState(original.platform === "douyin");
  const item = selected || original;
  const activeId = useRef(original.id);
  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const youtubeSeek = useRef<((seconds: number) => void) | null>(null);
  const [commentCount, setCommentCount] = useState({ id: "", total: 0 });
  const reportCount = useCallback((total: number) => setCommentCount({ id: item.id, total }), [item.id]);
  const totalComments = commentCount.id === item.id ? commentCount.total : item.replies;
  const details = useWatch<{ description: string; publishedAt?: string | null; views?: number | null }>(item.platform === "youtube" ? "/api/videos/" + item.id + "/youtube-details" : item.platform === "bilibili" && !item.description ? "/api/videos/" + item.id + "/watch?kind=details" : null);
  const related = useWatch<{ items: WatchVideo[] }>(item.platform === "bilibili" ? "/api/videos/" + item.id + "/watch?kind=related" : null);
  const queue = [...new Map([...history, ...playlist].map(v => [v.externalId, v])).values()];
  const next = queue[queue.findIndex(v => v.externalId === item.externalId) + 1] || related.data?.items[0];
  function select(video: WatchVideo) { activeId.current = video.id; setSelected(video); setHistory(current => [...current.filter(v => v.externalId !== video.externalId), video]); setPortrait(video.platform === "douyin"); }
  async function action(patch: object) {
    const target = item;
    await change(target, patch);
    const merge = (video: WatchVideo): WatchVideo => ({ ...video, state: { saved: false, later: false, readState: "unread", ...video.state, ...patch } });
    setHistory(current => current.map(video => video.id === target.id ? merge(video) : video));
    setSelected(current => activeId.current === target.id ? merge(current?.id === target.id ? current : target) : current);
  }
  const preview = item.id.startsWith("preview-");
  const transcriptTime = item.id === original.id && ["bilibili", "douyin"].includes(item.platform)
    ? initialTime : undefined;
  return <><div className="watch-layout"><section className="watch-main"><div className={"watch-player-wrap" + (portrait ? " watch-portrait" : "")}>{item.platform === "youtube" ? <YoutubePlayer key={item.id} item={item} onNext={next ? () => select(next) : undefined} seekRef={youtubeSeek} /> : <NativeVideoPlayer key={item.id} item={item} onDimensions={(w, h) => setPortrait(w < h)} onNext={next ? () => select(next) : undefined} videoElementRef={videoElementRef} initialTime={transcriptTime} />}<div className="watch-back"><button aria-label="返回视频列表" title="返回视频列表" onClick={close}><ArrowLeft size={21} /></button></div></div><div data-watch-details className="watch-details"><div className="watch-author-row"><div className="watch-avatar size-11">{item.avatarUrl ? <img src={item.avatarUrl} alt="" referrerPolicy="no-referrer" /> : (item.author || "视").slice(0, 1)}</div><div className="min-w-0"><p className="truncate text-sm font-medium text-[#fb7299]">{item.author || "视频作者"}</p><p className="mt-1 text-xs text-[var(--watch-muted)]">{preview ? "相关推荐" : item.sources[0]?.source.folder || "我的订阅"} · {item.platform === "youtube" ? "YouTube" : item.platform === "bilibili" ? "B站" : "抖音"}</p></div><div className="watch-actions">{!preview && <><KeepInLibrary key={item.id} itemId={item.id} initiallyKept={!!item.libraryAt} /><Action run={() => action({ saved: !item.state?.saved })}><Heart size={19} className={item.state?.saved ? "fill-current text-pink-500" : ""} />{item.state?.saved ? "已收藏" : "收藏"}</Action><Action run={() => action({ later: !item.state?.later })}><Clock size={19} />{item.state?.later ? "移出稍后看" : "稍后看"}</Action><Action run={() => action({ readState: item.state?.readState === "read" ? "unread" : "read" })}><Check size={19} />{item.state?.readState === "read" ? "已看" : "标为已看"}</Action></>}<a href={item.originalUrl} target="_blank" rel="noreferrer" className="watch-open-original"><ExternalLink size={19} />在{item.platform === "youtube" ? "YouTube" : item.platform === "bilibili" ? "B站" : "抖音"}打开</a></div></div><DialogTitle className="watch-title">{item.title}</DialogTitle><DialogDescription className="watch-metadata">{item.metrics?.views != null && <span>▷ {count(item.metrics.views)}播放</span>}{item.metrics?.likes != null && <span>♡ {count(item.metrics.likes)}</span>}<span title={item.metrics?.publishedLabel}>{!details.data?.publishedAt && item.metrics?.dateApproximate && item.publishedAt ? "约 " : ""}{date(details.data?.publishedAt || item.publishedAt)}</span></DialogDescription><p className="mt-5 text-xs text-[var(--watch-muted)]">{item.externalId}</p><p className="watch-description">{item.description || details.data?.description || (details.loading ? "正在加载简介…" : details.error ? "简介暂时无法获取。" : "暂无简介。")}</p>{preview && <p className="mt-5 text-xs text-[var(--watch-muted)]">正在预览推荐视频，未添加到订阅。</p>}</div></section><aside data-watch-sidebar className="watch-sidebar"><Tabs defaultValue={transcriptTime === undefined ? "related" : "transcript"} className="flex min-h-0 flex-1 flex-col gap-0"><div className="watch-tabs-row"><TabsList className="watch-tabs"><TabsTrigger value="related">相关视频</TabsTrigger>{["bilibili", "douyin"].includes(item.platform) && <TabsTrigger value="transcript">逐字稿</TabsTrigger>}<TabsTrigger value="comments">评论{totalComments != null ? " " + count(totalComments) : ""}</TabsTrigger><TabsTrigger value="playlist">播放列表 <span className="ml-1 text-xs opacity-60">{queue.length}</span></TabsTrigger></TabsList><button aria-label="关闭播放器" title="关闭播放器" className="watch-close" onClick={close}><X size={18} /></button></div><TabsContent value="related" className="watch-tab-panel">{item.platform === "bilibili" ? <>{related.loading && <Loading />}{related.error && <Failed message={related.error} retry={related.reload} />}{related.data?.items.map(video => <VideoRow key={video.externalId} item={video} current={item.externalId} select={select} />)}{related.data && !related.data.items.length && <p className="p-8 text-center text-sm text-[var(--watch-muted)]">这个视频暂时没有相关推荐</p>}</> : <p className="p-8 text-sm leading-7 text-[var(--watch-muted)]">{item.platform === "youtube" ? "YouTube" : "抖音"}的相关推荐请在原站查看，也可以切换播放列表继续观看订阅视频。</p>}</TabsContent><TabsContent value="comments" className="watch-tab-panel">{item.platform === "bilibili" ? <Comments key={item.id} id={item.id} originalUrl={item.originalUrl} onTotal={reportCount} /> : <p className="p-8 text-sm leading-7 text-[var(--watch-muted)]">{item.platform === "youtube" ? "YouTube" : "抖音"}评论请在原站查看。</p>}</TabsContent><TabsContent value="transcript" className="watch-tab-panel">{item.platform === "youtube" ? <p className="p-8 text-sm leading-7 text-[var(--watch-muted)]">可通过 YouTube 播放器的字幕按钮查看此视频的可用字幕。</p> : <VideoTranscript key={item.id} id={item.id} title={item.title} highlightTime={transcriptTime} version={item.id === original.id ? transcriptVersion : undefined} onSeek={seconds => { if (videoElementRef.current) videoElementRef.current.currentTime = seconds; }} />}</TabsContent><TabsContent value="playlist" className="watch-tab-panel"><p className="flex items-center gap-2 px-5 py-4 text-xs text-[var(--watch-muted)]"><ListVideo size={14} />本次观看与当前列表</p>{queue.map(video => <VideoRow key={video.externalId} item={video} current={item.externalId} select={select} />)}</TabsContent></Tabs></aside></div></>;
}
