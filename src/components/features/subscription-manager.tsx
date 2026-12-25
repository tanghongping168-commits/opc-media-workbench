"use client";
import { createContext, useContext, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { BiliSubscriptions } from "./bilibili-settings";
import { YoutubeSubscriptions } from "./youtube-settings";
import { DouyinSubscriptions } from "./douyin-settings";
import { Action, Status, stamp, useResource } from "./shared";
import { HistoryRangeSelect } from "./time-range";
const Manager = createContext<(tab?: "bilibili" | "douyin" | "youtube" | "rss") => void>(() => {});
export function useSubscriptionManager() {
  return useContext(Manager);
}
export function SubscriptionManagerProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false),
    [tab, setTab] = useState("bilibili");
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Manager.Provider
      value={(value) => {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setTab(value ?? "bilibili");
        setOpen(true);
      }}
    >
      {children}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value)
            window.dispatchEvent(new Event("opc:subscriptions-updated"));
        }}
      >
        <DialogContent onCloseAutoFocus={event=>{event.preventDefault();opener.current?.focus();}} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>添加与管理订阅</DialogTitle>
            <DialogDescription>
              添加关注的博主或文章来源，在阅读器里统一查看。
            </DialogDescription>
          </DialogHeader>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="bilibili">B站博主</TabsTrigger>
              <TabsTrigger value="douyin">抖音博主</TabsTrigger>
              <TabsTrigger value="youtube">YouTube 频道</TabsTrigger>
              <TabsTrigger value="rss">文章 RSS</TabsTrigger>
            </TabsList>
            <TabsContent value="bilibili">
              <BiliSubscriptions compact inline />
            </TabsContent>
            <TabsContent value="douyin"><DouyinSubscriptions /></TabsContent>
            <TabsContent value="youtube"><YoutubeSubscriptions /></TabsContent>
            <TabsContent value="rss">
              <RSSSubscriptions />
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </Manager.Provider>
  );
}
type RSSSource = {
  id: string;
  name: string;
  url: string;
  type: string;
  folder: string;
  status: string;
  intervalMin: number;
  historyDays: number;
  health: string;
  lastSuccessAt: string | null;
  lastError: string | null;
};
function RSSSubscriptions() {
  const resource = useResource<RSSSource[]>("/api/sources");
  const [name, setName] = useState(""),
    [url, setUrl] = useState(""),
    [folder, setFolder] = useState("文章订阅"),
    [interval, setInterval] = useState(60),
    [historyDays, setHistoryDays] = useState(365),
    [pending, setPending] = useState(false);
  const sources =
    resource.data?.filter((source) => source.type === "rss") ?? [];
  return (
    <div className="space-y-4 pt-4">
      <form
        className="panel space-y-4 p-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setPending(true);
          try {
            await api("/api/sources", {
              name,
              url,
              folder,
              intervalMin: interval,
              historyDays,
            });
            setName("");
            setUrl("");
            await resource.reload();
            toast.success("订阅已添加，正在同步文章");
          } catch (error) {
            toast.error((error as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        <label className="field">
          RSS / Atom 地址
          <input
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/feed.xml"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="field">
            订阅名称
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </label>
          <label className="field">
            文章分组
            <input
              required
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              maxLength={80}
            />
          </label>
          <label className="field">
            刷新间隔（分钟）
            <input
              type="number"
              min={15}
              max={10080}
              value={interval}
              onChange={(e) => setInterval(Number(e.target.value))}
            />
          </label>
        </div>
        <HistoryRangeSelect value={historyDays} onChange={setHistoryDays} />
        <p className="text-xs text-muted-foreground">超过 1 年未收藏自动移除，收藏保留。RSS 仅提供源中可用的条目。</p>
        <Button type="submit" disabled={pending || !url.trim() || !name.trim()}>
          {pending ? "正在添加…" : "添加并同步文章"}
        </Button>
      </form>
      <Status
        loading={resource.loading}
        error={resource.error}
        retry={resource.reload}
      />
      {sources.length === 0 && resource.data && (
        <p className="py-5 text-center text-sm text-muted-foreground">
          还没有文章订阅。支持普通 RSS / Atom，也可填写已有的公众号 RSS 地址。
        </p>
      )}
      {sources.map((source) => (
        <RSSSourceEditor
          key={source.id}
          source={source}
          reload={resource.reload}
        />
      ))}
    </div>
  );
}
function RSSSourceEditor({
  source,
  reload,
}: {
  source: RSSSource;
  reload: () => void;
}) {
  const [name, setName] = useState(source.name),
    [folder, setFolder] = useState(source.folder),
    [interval, setInterval] = useState(source.intervalMin),
    [historyDays, setHistoryDays] = useState(source.historyDays);
  return (
    <article className="panel space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-medium">{source.name}</h3>
          <p className="text-xs text-muted-foreground">
            {source.folder} ·{" "}
            {source.status === "active" ? "自动更新中" : "已暂停"} · 上次同步{" "}
            {stamp(source.lastSuccessAt)} · 获取近 {source.historyDays} 天
          </p>
        </div>
        <div className="flex gap-2">
          <Action
            disabled={source.status !== "active"}
            run={() => api("/api/sources/" + source.id + "/sync", {})}
          >
            立即同步
          </Action>
          <Action
            run={() =>
              api(
                "/api/sources/" + source.id,
                { status: source.status === "active" ? "paused" : "active" },
                "PATCH",
              )
            }
            onDone={reload}
          >
            {source.status === "active" ? "暂停" : "启用"}
          </Action>
        </div>
      </div>
      {source.lastError && (
        <p role="alert" className="text-xs text-destructive">
          {source.lastError}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          编辑订阅
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="field">
            显示名称
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            分组
            <input value={folder} onChange={(e) => setFolder(e.target.value)} />
          </label>
          <label className="field">
            刷新间隔
            <input
              type="number"
              min={15}
              max={10080}
              value={interval}
              onChange={(e) => setInterval(Number(e.target.value))}
            />
          </label>
          <HistoryRangeSelect label="文章获取范围" value={historyDays} onChange={setHistoryDays} />
          <div className="flex gap-2 sm:col-span-3">
            <Action
              run={() =>
                api(
                  "/api/sources/" + source.id,
                  { name, folder, intervalMin: interval, historyDays },
                  "PATCH",
                )
              }
              onDone={reload}
            >
              保存设置
            </Action>
            <Action
              run={() => api("/api/sources/" + source.id, undefined, "DELETE")}
              onDone={reload}
            >
              取消订阅（保留文章）
            </Action>
          </div>
        </div>
      </details>
    </article>
  );
}
