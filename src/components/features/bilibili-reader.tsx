/* eslint-disable @next/next/no-img-element -- Validated Bilibili CDN thumbnails use no-referrer. */
"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";

import { toast } from "sonner";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Heart,
  FileText,
  Play,
  Plus,
  RefreshCw,
  Search,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useMotionPreference } from "@/components/providers";
import { api } from "@/lib/client-api";
import type { VideoPage, VideoView } from "@/contracts/bilibili";
import { TimeRangeButtons } from "./time-range";
import { VideoSubscriptionTree } from "./video-subscription-tree";
import { TranscriptDialog } from "./video-transcript";
import { prefetchPlayback } from "./native-video-player";
import { VideoWatchDialog } from "./video-watch-dialog";
import { Status, useResource } from "./shared";
import {
  SubscriptionManagerProvider,
  useSubscriptionManager,
} from "./subscription-manager";
import {
  useCreators,
} from "./bilibili-settings";
import { CurrentCreatorSyncNotice, needsSyncAttention, SyncFeedbackDialog } from "./sync-feedback";
const XDynamicsFeed = dynamic(() => import("./x-dynamics-feed").then(module => module.XDynamicsFeed));

function duration(value: number | null | undefined) {
  if (value == null) return "";
  const seconds = Math.floor(value),
    hours = Math.floor(seconds / 3600);
  return (
    (hours ? hours + ":" : "") +
    String(Math.floor(seconds / 60) % 60).padStart(hours ? 2 : 1, "0") +
    ":" +
    String(seconds % 60).padStart(2, "0")
  );
}
function views(value: number | null | undefined) {
  return value == null
    ? ""
    : value >= 10000
      ? (value / 10000).toFixed(1) + "万播放"
      : value.toLocaleString("zh-CN") + "播放";
}
function published(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString("zh-CN", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "发布时间未知";
}
export function ReaderHome({ articleView }: { articleView: React.ReactNode }) {
  return (
    <SubscriptionManagerProvider>
      <ReaderTabs articleView={articleView} />
    </SubscriptionManagerProvider>
  );
}
function ReaderTabs({ articleView }: { articleView: React.ReactNode }) {
  const manage = useSubscriptionManager();
  const params = useSearchParams();
  const [tab, setTab] = useState(params.get("view") === "articles" ? "articles" : params.get("view") === "posts" ? "posts" : "videos");
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <TabsList
          aria-label="内容类型"
          className="!h-auto rounded-lg border bg-card p-1"
        >
          <TabsTrigger value="articles" className="reader-type-tab">
            文章
          </TabsTrigger>
          <TabsTrigger value="videos" className="reader-type-tab">
            <Video size={15} />
            视频
          </TabsTrigger>
          <TabsTrigger value="posts" className="reader-type-tab">贴文</TabsTrigger>
        </TabsList>
        {tab !== "posts" && <button
          onClick={() => manage("bilibili")}
          className="flex items-center gap-1.5 text-xs text-primary"
        >
          <Plus size={14} />
          添加博主
        </button>}
      </div>
      <TabsContent value="videos">
        <VideoReader />
      </TabsContent>
      <TabsContent value="articles">{articleView}</TabsContent>
      <TabsContent value="posts"><XDynamicsFeed /></TabsContent>
    </Tabs>
  );
}
function VideoReader() {
  const manage = useSubscriptionManager();
  const creators = useCreators(),
    { reduced } = useMotionPreference();
  const [filter, setFilter] = useState("all"),
    [platform, setPlatform] = useState("all"),
    [sourceId, setSource] = useState(""),
    [folder, setFolder] = useState(""),
    [q, setQ] = useState(""),
    [search, setSearch] = useState(""),
    [sort, setSort] = useState("latest"),
    [page, setPage] = useState(1),
    [days, setDays] = useState("365"),
    [selected, setSelected] = useState<VideoView | null>(null);
  const [transcriptItem, setTranscriptItem] = useState<VideoView | null>(null);
  const [syncOpen, setSyncOpen] = useState(false), [syncFocus, setSyncFocus] = useState<string | null>(null);
  const syncTrigger = useRef<HTMLButtonElement | null>(null);
  const syncIssueCount = creators.creators.filter(needsSyncAttention).length;
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const query = new URLSearchParams({
    platform,
    state: filter,
    page: String(page),
    sort,
    q: search,
    days,
    ...(sourceId ? { sourceId } : {}),
    ...(folder ? { folder } : {}),
  });
  const resource = useResource<VideoPage>("/api/videos?" + query);
  useEffect(() => {
    const rename = (event: Event) => { const { from, to } = (event as CustomEvent<{ from: string; to: string }>).detail; setFolder(value => value === from ? to : value); setPage(1); };
    const removed = (event: Event) => { if ((event as CustomEvent<{ sourceId: string }>).detail.sourceId === sourceId) { setSource(""); setFolder(""); setPlatform("all"); setFilter("all"); setPage(1); } };
    window.addEventListener("opc:category-change", rename);
    window.addEventListener("opc:subscription-removed", removed);
    window.addEventListener("opc:subscriptions-updated", resource.reload);
    return () => { window.removeEventListener("opc:category-change", rename); window.removeEventListener("opc:subscription-removed", removed); window.removeEventListener("opc:subscriptions-updated", resource.reload); };
  }, [resource.reload, sourceId]);
  useEffect(() => {
    const pages = resource.data?.pages;
    if (pages !== undefined && page > Math.max(1, pages)) {
      const timer = setTimeout(() => setPage(Math.max(1, pages)), 0);
      return () => clearTimeout(timer);
    }
  }, [resource.data?.pages, page]);
  useEffect(() => {
    if (!creators.syncing) {
      const finalRefresh = setTimeout(resource.reload, 0);
      return () => clearTimeout(finalRefresh);
    }
    const timer = setInterval(resource.reload, 4000);
    return () => clearInterval(timer);
  }, [creators.syncing, resource.reload]);
  const current = creators.creators.find((source) => source.id === sourceId);
  const platformName = platform === "bilibili" ? "B站" : platform === "douyin" ? "抖音" : platform === "youtube" ? "YouTube" : "";
  const title =
    current?.name ||
    (folder ? (platformName ? platformName + " · " : "") + folder : "") ||
    (platformName && filter === "all" ? platformName + "视频" : "") ||
    {
      all: "全部视频",
      saved: "收藏",
      later: "稍后看",
      watched: "已看历史",
      unread: "未看视频",
    }[filter];
  const counts = resource.data?.counts;
  const statuses = [
    { id: "all", label: "全部视频", icon: Video, count: counts?.all },
    { id: "saved", label: "收藏", icon: Heart, count: counts?.saved },
    { id: "later", label: "稍后看", icon: Clock, count: counts?.later },
    { id: "watched", label: "已看历史", icon: Check, count: counts?.watched },
  ];
  function selectStatus(value: string) {
    setFilter(value);
    setSource("");
    setFolder("");
    setPlatform("all");
    setPage(1);
  }
  function selectCreator(value: string, group = "") {
    setFilter("all");
    setSource(value);
    setFolder(group);
    setPlatform(value ? creators.creators.find(source => source.id === value)?.type || "all" : "all");
    setPage(1);
  }
  const treeProps = {
    creators: creators.creators,
    selection: { sourceId, folder, platform },
    onSelect: (value: { sourceId: string; folder: string; platform: string }) => {
      setFilter("all"); setSource(value.sourceId); setFolder(value.folder); setPlatform(value.platform); setPage(1);
    },
    onChanged: () => Promise.all([creators.reload(), resource.reload()]),
  };
  async function change(item: VideoView, patch: object) {
    await api("/api/items/" + item.id + "/state", patch, "PATCH");
    setSelected((previous) =>
      previous?.id === item.id
        ? {
            ...previous,
            state: {
              saved: false,
              later: false,
              readState: "unread",
              ...previous.state,
              ...patch,
            },
          }
        : previous,
    );
    await resource.reload();
  }
  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[268px_minmax(0,1fr)]">
      <aside
        aria-label="视频订阅筛选"
        className="hidden min-w-0 self-start rounded-2xl border bg-card/70 p-4 lg:block"
      >
        <div className="space-y-1">
          {statuses.map((status) => (
            <button
              key={status.id}
              onClick={() => selectStatus(status.id)}
              aria-pressed={filter === status.id && !sourceId && !folder && platform === "all"}
              className="creator-nav"
            >
              <status.icon size={15} />
              <span className="flex-1 text-left">{status.label}</span>
              <span className="text-xs tabular-nums text-muted-foreground">
                {status.count ?? "—"}
              </span>
            </button>
          ))}
        </div>
        <VideoSubscriptionTree {...treeProps} />
        {!creators.creators.length && (
          <p className="px-2 py-3 text-xs leading-6 text-muted-foreground">
            添加你关注的博主，视频会出现在这里。
          </p>
        )}
      </aside>
      <section className="min-w-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">
              {title}
              <span className="ml-3 text-sm font-normal tabular-nums text-muted-foreground">
                {resource.data?.total ?? "—"}
              </span>
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              关注的人，更新的事。都在这里。
            </p>
          </div>
          <div className="flex items-center gap-1">
          <Button ref={syncTrigger} size="sm" variant="ghost" onClick={() => { setSyncFocus(null); setSyncOpen(true); }}>
            <RefreshCw size={14} />同步状态
            {syncIssueCount > 0 && <span aria-label={syncIssueCount + " 位博主需要处理"} className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-destructive">{syncIssueCount}</span>}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              resource.reload();
              creators.reload();
            }}
          >
            <RefreshCw size={14} />
            刷新列表
          </Button>
          </div>
        </div>
        <details className="mb-4 rounded-lg border bg-card/70 p-3 lg:hidden">
          <summary className="cursor-pointer text-xs font-medium">分类与博主</summary>
          <VideoSubscriptionTree {...treeProps} />
        </details>
        <div className="mb-5 flex flex-wrap gap-3">
          <label className="field min-w-[180px] flex-1">
            <span className="sr-only">搜索视频</span>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-3.5 text-muted-foreground"
              />
              <input
                className="!pl-9"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder="搜索标题或博主…"
              />
            </div>
          </label>
          <label className="field">
            <span className="sr-only">视频平台</span>
            <select value={platform} onChange={event => { setPlatform(event.target.value); setSource(""); setFolder(""); setPage(1); }}>
              <option value="all">全部平台</option>
              <option value="bilibili">B站</option>
              <option value="douyin">抖音</option>
              <option value="youtube">YouTube</option>
            </select>
          </label>
          <label className="field">
            <span className="sr-only">视频排序</span>
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
            >
              <option value="latest">最新发布</option>
              <option value="oldest">最早发布</option>
            </select>
          </label>
          <label className="field bili-mobile-selector">
            <span className="sr-only">选择博主</span>
            <select
              value={sourceId}
              onChange={(e) => selectCreator(e.target.value)}
            >
              <option value="">全部博主</option>
              {creators.creators.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name} · {source.videoCount}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="sr-only">视频状态</span>
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">全部状态</option>
              <option value="unread">未看</option>
              <option value="saved">收藏</option>
              <option value="later">稍后看</option>
              <option value="watched">已看</option>
            </select>
          </label>
        </div>
        <TimeRangeButtons value={days} saved={filter === "saved"} onChange={value=>{setDays(value);setPage(1);}} />
        <Status
          error={creators.error}
          loading={false}
          retry={creators.reload}
        />
        <CurrentCreatorSyncNotice source={current} onDetails={() => { setSyncFocus(current?.id ?? null); setSyncOpen(true); }} />
        <SyncFeedbackDialog open={syncOpen} onOpenChange={setSyncOpen} sources={creators.creators} focusId={syncFocus} onFocusChange={setSyncFocus} onRefresh={() => { creators.reload(); resource.reload(); }} onShowCreator={source => selectCreator(source.id)} onManage={source => manage(source.type === "youtube" ? "youtube" : source.type === "douyin" ? "douyin" : "bilibili")} onReturnFocus={() => syncTrigger.current?.focus()} error={creators.error} loading={creators.loading} />
        <Status
          error={resource.error}
          loading={!resource.data && resource.loading}
          retry={resource.reload}
        />
        <AnimatePresence mode="wait">
          <motion.div
            key={[sourceId, folder, filter, page, search, sort, days, platform].join(":")}
            initial={reduced ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            className="grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
          >
            {resource.data?.items.map((item) => (
              <article key={item.id} className="group min-w-0">
                <button
                  className="block w-full text-left"
                  onClick={() => setSelected({ ...item, avatarUrl: creators.creators.find(source => item.sources.some(link => link.source.id === source.id))?.cursor?.avatarUrl })}
                  onPointerEnter={() => { if (item.platform === "bilibili") prefetchPlayback(item.id); }}
                  onFocus={() => { if (item.platform === "bilibili") prefetchPlayback(item.id); }}
                  aria-label={"播放视频：" + item.title}
                >
                  <div className="relative mb-3 aspect-video overflow-hidden rounded-lg border bg-muted">
                    {item.coverUrl ? (
                      <img
                        src={item.coverUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.025]"
                      />
                    ) : (
                      <span className="grid size-full place-items-center text-muted-foreground">
                        <Video size={28} />
                      </span>
                    )}
                    <span className="absolute inset-0 grid place-items-center bg-black/0 transition-colors group-hover:bg-black/15">
                      <Play
                        size={36}
                        className="rounded-full bg-black/50 p-2 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                      />
                    </span>
                    {item.metrics?.duration != null && (
                      <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-[11px] tabular-nums text-white">
                        {duration(item.metrics.duration)}
                      </span>
                    )}
                    <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">{item.platform === "youtube" ? "YouTube" : item.platform === "douyin" ? "抖音" : "B站"}</span>
                    {item.state?.readState === "read" && (
                      <span className="absolute right-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                        已看
                      </span>
                    )}
                  </div>
                  <h2 className="line-clamp-2 min-h-10 text-sm font-medium leading-5 transition-colors group-hover:text-primary">
                    {item.title}
                  </h2>
                </button>
                <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="min-w-0 flex-1 truncate">
                    {item.sources[0]?.source.name || item.author || "视频"}
                  </span>
                  <span>{item.platform === "douyin" && item.metrics?.views == null && item.metrics?.likes != null ? item.metrics.likes.toLocaleString("zh-CN") + "赞" : views(item.metrics?.views)}</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <time className="text-[11px] text-muted-foreground">
                    {item.metrics?.dateApproximate && item.publishedAt ? "约 " : ""}{published(item.publishedAt)}
                  </time>
                  <div className="flex items-center">
                    {["bilibili", "douyin"].includes(item.platform) && <button type="button" aria-label={"提取文案：" + item.title} title="提取口播逐字稿" className="grid min-h-9 min-w-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-primary" onClick={() => setTranscriptItem(item)}><FileText size={14} /></button>}
                    <VideoAction
                      label={
                        (item.state?.saved ? "取消收藏：" : "收藏：") +
                        item.title
                      }
                      active={!!item.state?.saved}
                      icon={Heart}
                      run={() => change(item, { saved: !item.state?.saved })}
                    />
                    <VideoAction
                      label={
                        (item.state?.later ? "移出稍后看：" : "稍后看：") +
                        item.title
                      }
                      active={!!item.state?.later}
                      icon={Clock}
                      run={() => change(item, { later: !item.state?.later })}
                    />
                    <VideoAction
                      label={
                        (item.state?.readState === "read"
                          ? "标为未看："
                          : "标为已看：") + item.title
                      }
                      active={item.state?.readState === "read"}
                      icon={Check}
                      run={() =>
                        change(item, {
                          readState:
                            item.state?.readState === "read"
                              ? "unread"
                              : "read",
                        })
                      }
                    />
                  </div>
                </div>
              </article>
            ))}
          </motion.div>
        </AnimatePresence>
        {resource.data?.total === 0 && (
          <div className="grid min-h-[320px] place-content-center gap-3 rounded-xl border border-dashed p-8 text-center">
            <Video size={32} className="mx-auto text-muted-foreground" />
            <h2 className="font-medium">
              {creators.creators.length
                ? "这里还没有符合条件的视频"
                : "把你关注的 UP 主放进来"}
            </h2>
            <p className="max-w-sm text-sm leading-7 text-muted-foreground">
              {creators.creators.length
                ? "试试切换博主或筛选条件。首次同步时，视频会陆续出现在这里。"
                : "只需一个 B站主页链接，便能集中浏览博主的历史投稿和最新更新。"}
            </p>
            <Button asChild className="mx-auto mt-2">
              <button onClick={() => manage("bilibili")}>
                <Plus size={15} />
                添加博主
              </button>
            </Button>
          </div>
        )}
        {!!resource.data?.pages && (
          <nav
            aria-label="视频分页"
            className="mt-8 flex items-center justify-center gap-4 border-t pt-5"
          >
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={14} />
              上一页
            </Button>
            <span className="text-xs text-muted-foreground">
              第 {page} / {resource.data.pages} 页 · 共 {resource.data.total}{" "}
              个视频
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= resource.data.pages}
              onClick={() => setPage(page + 1)}
            >
              下一页
              <ChevronRight size={14} />
            </Button>
          </nav>
        )}
      </section>
      <VideoPlayer
        playlist={resource.data?.items}
        item={selected}
        close={() => setSelected(null)}
        change={change}
      />
      <TranscriptDialog item={transcriptItem} close={() => setTranscriptItem(null)} />
    </div>
  );
}
export function VideoPlayer(props: { item: VideoView | null; close: () => void; change: (item: VideoView, patch: object) => Promise<void>; playlist?: VideoView[]; initialTime?: number; transcriptVersion?: string }) {
  return <VideoWatchDialog {...props} />;
}

function VideoAction({
  label,
  active,
  icon: Icon,
  run,
}: {
  label: string;
  active: boolean;
  icon: typeof Heart;
  run: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      disabled={pending}
      title={label}
      className={
        "grid min-h-9 min-w-9 place-items-center rounded-lg transition-colors hover:bg-accent disabled:opacity-50 " +
        (active ? "text-primary" : "text-muted-foreground")
      }
      onClick={async () => {
        setPending(true);
        try {
          await run();
        } catch (error) {
          toast.error((error as Error).message);
        } finally {
          setPending(false);
        }
      }}
    >
      <Icon
        size={14}
        className={active && Icon === Heart ? "fill-current" : ""}
      />
    </button>
  );
}
