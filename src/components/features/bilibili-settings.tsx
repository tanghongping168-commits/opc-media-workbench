/* eslint-disable @next/next/no-img-element -- Validated Bilibili CDN images use no-referrer. */
"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Check,
  ExternalLink,
  Plus,
  RefreshCw,
  Settings2,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client-api";
import { youtubeCursor, youtubeSectionOptions, type YoutubeSection } from "@/contracts/youtube";
import { YoutubeSectionPicker } from "./youtube-section-picker";
import type { CreatorView } from "@/contracts/bilibili";
import { Action, stamp, Status, useResource } from "./shared";
import { HistoryRangeSelect } from "./time-range";
import { VideoCategoryPicker, notifyCategoryChange } from "./video-category-picker";
import { UnsubscribeDialog } from "./unsubscribe-dialog";

export function useCreators(platform?: "bilibili" | "douyin" | "youtube") {
  const resource = useResource<CreatorView[]>("/api/sources");
  const syncing = resource.data?.some(
    (source) => ["bilibili", "douyin", "youtube"].includes(source.type) && source.activeJob,
  );
  const reload = resource.reload;
  useEffect(() => {
    const timer = setInterval(resource.reload, syncing ? 3000 : 15000);
    return () => clearInterval(timer);
  }, [resource.reload, syncing]);
  useEffect(() => {
    const refresh = () => reload();
    window.addEventListener("opc:subscriptions-updated", refresh);
    return () =>
      window.removeEventListener("opc:subscriptions-updated", refresh);
  }, [reload]);
  return {
    ...resource,
    creators:
      resource.data?.filter((source) => platform ? source.type === platform : ["bilibili", "douyin", "youtube"].includes(source.type)) ?? [],
    syncing,
  };
}
export function CreatorAvatar({
  source,
  small = false,
}: {
  source: CreatorView;
  small?: boolean;
}) {
  const avatar = source.avatarUrl || source.cursor?.avatarUrl;
  const [failed, setFailed] = useState<string | null>(null);
  return avatar && avatar !== failed ? (
    <img
      src={avatar}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(avatar)}
      className={
        (small ? "size-6" : "size-10") + " shrink-0 rounded-full object-cover"
      }
    />
  ) : (
    <span
      className={
        (small ? "size-6 text-[10px]" : "size-10 text-sm") +
        " grid shrink-0 place-items-center rounded-full bg-accent text-primary"
      }
    >
      {source.name.slice(0, 1)}
    </span>
  );
}
export function CreatorSyncState({ source }: { source: CreatorView }) {
  if (source.status === "paused")
    return <span className="text-muted-foreground">自动同步已暂停</span>;
  if (source.activeJob)
    return (
      <span className="inline-flex items-center gap-1.5 text-primary">
        <RefreshCw size={12} className="animate-spin" />
        正在同步 · 范围内已导入 {source.videoCount}
      </span>
    );
  if (source.lastError)
    return <span className="text-destructive">同步未完成</span>;
  if (source.cursor?.historyComplete)
    return (
      <span className="inline-flex items-center gap-1.5">
        <Check size={12} />
        所选范围已同步 · {source.videoCount} 个视频
      </span>
    );
  return (
    <span className="text-muted-foreground">
      范围导入待继续 · 已导入 {source.videoCount} 个视频
    </span>
  );
}
export function BiliSubscriptions({
  compact = false,
  inline = false,
}: {
  compact?: boolean;
  inline?: boolean;
}) {
  const resource = useCreators("bilibili");
  const [url, setUrl] = useState(""),
    [name, setName] = useState(""),
    [folder, setFolder] = useState("未分类"),
    [intervalMin, setInterval] = useState(60),
    [historyDays, setHistoryDays] = useState(365),
    [pending, setPending] = useState(false);
  return (
    <section id="bilibili-subscriptions" className="mb-6 scroll-mt-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={compact ? "section-heading" : "page-heading"}>
            B站订阅
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            粘贴 UP 主主页，导入所选时间内的公开投稿，之后持续检查更新。
          </p>
        </div>
        {!inline && (
          <Button asChild variant="outline">
            <Link href="/feed">
              <Video size={15} />
              查看视频
            </Link>
          </Button>
        )}
      </div>
      <form
        className="panel space-y-4 p-5"
        onSubmit={async (event) => {
          event.preventDefault();
          setPending(true);
          try {
            const result = await api<{ paused: boolean }>(
              "/api/bilibili/subscriptions",
              { url, name, folder, intervalMin, historyDays },
            );
            toast.success(
              result.paused
                ? "这个 UP 主已订阅，当前处于暂停状态"
                : "已添加订阅，正在后台导入视频",
            );
            setUrl("");
            setName("");
            await resource.reload();
            notifyCategoryChange();
          } catch (error) {
            toast.error((error as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        <label className="field">
          UP 主主页链接或 UID
          <input
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://space.bilibili.com/385670211"
            autoComplete="off"
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="field">
            显示名称（选填）
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              placeholder="自动获取博主名称"
            />
          </label>
          <VideoCategoryPicker value={folder} onChange={setFolder} />
          <label className="field">
            检查更新间隔
            <select
              value={intervalMin}
              onChange={(e) => setInterval(Number(e.target.value))}
            >
              <option value={15}>每 15 分钟</option>
              <option value={30}>每 30 分钟</option>
              <option value={60}>每小时</option>
              <option value={360}>每 6 小时</option>
              <option value={1440}>每天</option>
            </select>
          </label>
        </div>
        <HistoryRangeSelect value={historyDays} onChange={setHistoryDays} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            按发布时间导入，默认近 1 年；收藏长期保留，超过 1 年未收藏自动移除。
          </p>
          <Button
            type="submit"
            disabled={pending || !url.trim() || !folder.trim()}
          >
            {pending ? (
              <RefreshCw size={15} className="animate-spin" />
            ) : (
              <Plus size={15} />
            )}{" "}
            {pending ? "正在添加…" : "添加并同步投稿"}
          </Button>
        </div>
      </form>
      <Status
        error={resource.error}
        loading={!resource.data && resource.loading}
        retry={resource.reload}
      />
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">
          已订阅 UP 主{" "}
          <span className="ml-2 text-muted-foreground">
            {resource.creators.length}
          </span>
        </h3>
        <Button size="sm" variant="ghost" onClick={resource.reload}>
          <RefreshCw size={14} />
          刷新状态
        </Button>
      </div>
      {resource.data && !resource.creators.length && (
        <div className="rounded-xl border border-dashed p-7 text-center text-sm text-muted-foreground">
          还没有订阅博主。添加一个主页链接，就能集中浏览 TA 的视频。
        </div>
      )}
      <div className="space-y-3">
        {resource.creators.map((source) => (
          <CreatorSettings
            key={source.id}
            source={source}
            reload={resource.reload}
          />
        ))}
      </div>
    </section>
  );
}
export function CreatorSettings({
  source,
  reload,
}: {
  source: CreatorView;
  reload: () => void;
}) {
  const selectedSections = () => youtubeCursor.safeParse(source.cursor).data?.sections || ["videos"] as YoutubeSection[];
  const [sections, setSections] = useState<YoutubeSection[]>(selectedSections);
  const [editing, setEditing] = useState(false),
    [name, setName] = useState(source.name),
    [folder, setFolder] = useState(source.folder),
    [interval, setInterval] = useState(source.intervalMin),
    [historyDays, setHistoryDays] = useState(source.historyDays);
  return (
    <article className="panel p-4">
      <div className="flex flex-wrap items-start gap-3">
        <CreatorAvatar source={source} />
        <div className="min-w-0 flex-1">
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className="font-semibold hover:text-primary"
          >
            {source.name} <ExternalLink size={12} className="inline" />
          </a>
          <p className="mt-1 text-xs text-muted-foreground">
            {source.type === "youtube" ? "YouTube" : source.type === "douyin" ? "抖音" : "B站"} · {source.folder} · 每 {source.intervalMin}{" "}
            分钟检查 · 获取近 {source.historyDays} 天{source.type === "youtube" && " · " + youtubeSectionOptions.filter(option => selectedSections().includes(option.id)).map(option => option.label).join("、")}
          </p>
          <div className="mt-2 text-xs">
            <CreatorSyncState source={source} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {source.type === "douyin" && <Action run={async () => { await api("/api/douyin/connection", { url: source.url }); toast.info("请在打开的博主主页中完成登录或验证，再点击立即同步。"); }}>连接验证</Action>}
          {source.type === "douyin" && <Action disabled={source.status !== "active" || !!source.activeJob} run={() => api("/api/douyin/subscriptions/" + source.id + "/rescan", {})} onDone={reload}>重新扫描</Action>}
          <Action
            disabled={source.status !== "active" || !!source.activeJob}
            run={async () => {
              await api("/api/sources/" + source.id + "/sync", {});
              toast.success("同步任务已排队，将继续未完成的导入");
            }}
            onDone={reload}
          >
            <RefreshCw size={13} />
            立即同步
          </Action>
          <Action
            run={async () => {
              const status = source.status === "active" ? "paused" : "active";
              await api("/api/sources/" + source.id, { status }, "PATCH");
              if (status === "active")
                await api("/api/sources/" + source.id + "/sync", {});
            }}
            onDone={reload}
          >
            {source.status === "active" ? "暂停" : "启用并同步"}
          </Action>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { if (!editing) { setName(source.name); setFolder(source.folder); setInterval(source.intervalMin); setHistoryDays(source.historyDays); setSections(selectedSections()); } setEditing(!editing); }}
            aria-expanded={editing}
          >
            <Settings2 size={14} />
            编辑
          </Button>
        </div>
      </div>
      {source.lastError && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-destructive/5 p-3 text-xs leading-6 text-destructive"
        >
          {source.lastError} 已导入的视频仍可浏览。
        </p>
      )}
      <p className="mt-3 text-[11px] text-muted-foreground">
        上次完整同步：{stamp(source.lastSuccessAt)}{" "}
        {source.status === "active" &&
          "· 下次检查：" + stamp(source.nextCheckAt)}
      </p>
      {editing && (
        <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-3">
          <label className="field">
            博主显示名称
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </label>
          <VideoCategoryPicker value={folder} onChange={setFolder} />
          <label className="field">
            间隔（分钟）
            <input
              type="number"
              min={15}
              max={10080}
              value={interval}
              onChange={(e) => setInterval(Number(e.target.value))}
            />
          </label>
          {source.type === "youtube" && <YoutubeSectionPicker value={sections} onChange={setSections} />}
          <HistoryRangeSelect label="博主获取范围" value={historyDays} onChange={setHistoryDays} />
          <div className="flex gap-2 sm:col-span-3">
            <Action
              disabled={!name.trim() || !folder.trim() || source.type === "youtube" && !sections.length}
              run={() =>
                api(
                  "/api/sources/" + source.id,
                  { name, folder, intervalMin: interval, historyDays, ...(source.type === "youtube" ? { youtubeSections: sections } : {}) },
                  "PATCH",
                )
              }
              onDone={() => {
                setEditing(false);
                reload();
                notifyCategoryChange();
              }}
            >
              保存订阅设置
            </Action>
            <UnsubscribeDialog source={source} onDone={reload} />
          </div>
        </div>
      )}
    </article>
  );
}
