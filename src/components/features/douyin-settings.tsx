"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client-api";
import type { DouyinCreator } from "@/contracts/douyin";
import { CreatorSettings, useCreators } from "./bilibili-settings";
import { Action, Status, stamp, useResource } from "./shared";
import { HistoryRangeSelect } from "./time-range";
import { VideoCategoryPicker } from "./video-category-picker";

export function DouyinSubscriptions() {
  const resource = useCreators("douyin");
  const connection = useResource<{ connected: boolean; open: boolean; savedAt: string | null }>("/api/douyin/connection");
  const [url, setUrl] = useState(""), [name, setName] = useState(""), [folder, setFolder] = useState("未分类"), [intervalMin, setIntervalMin] = useState(60), [historyDays, setHistoryDays] = useState(365);
  const [pending, setPending] = useState(false), [error, setError] = useState(""), [candidates, setCandidates] = useState<DouyinCreator[]>([]), [selected, setSelected] = useState("");
  const reloadConnection = connection.reload;
  useEffect(() => { if (!connection.data?.open) return; const timer = setInterval(reloadConnection, 5000); return () => clearInterval(timer); }, [connection.data?.open, reloadConnection]);
  async function add(creator: DouyinCreator) {
    const result = await api<{ paused: boolean }>("/api/douyin/subscriptions", { url: creator.url, name: name || creator.name, folder, intervalMin, historyDays });
    toast.success(result.paused ? "此博主已订阅，目前已暂停" : "已添加抖音博主，正在后台导入作品");
    setUrl(""); setName(""); setCandidates([]); setSelected("");
    await resource.reload();
    window.dispatchEvent(new Event("opc:subscriptions-updated"));
  }
  return (
    <section id="douyin-subscriptions" className="space-y-4">
      <div><h2 className="section-heading">抖音订阅</h2><p className="mt-1 text-sm text-muted-foreground">粘贴博主主页或分享链接，自动导入公开作品。搜索链接会先列出博主供你选择。</p></div>
      <div className="rounded-xl border bg-muted/30 p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-medium">{connection.data?.connected ? "抖音登录状态已保存" : "连接本机抖音"}</p><p className="mt-1 text-xs leading-6 text-muted-foreground">点击后在本机独立浏览器窗口完成登录或验证，登录状态仅保存在本项目的本地目录。完成后回到这里解析或重试同步。</p></div>
          <Action run={async () => { await api("/api/douyin/connection", { url }); toast.info("请在打开的浏览器窗口中登录抖音；完成后回到工作台重试。"); await connection.reload(); }}>连接抖音 / 完成验证</Action>
          <Button variant="ghost" size="sm" onClick={connection.reload}>检查连接</Button>
        </div>
        {connection.data?.savedAt && <p className="mt-2 text-xs text-muted-foreground">上次保存：{stamp(connection.data.savedAt)}{connection.data.open ? " · 连接窗口已打开" : ""}。登录过期或平台要求验证时需重新连接。</p>}
        {connection.error && <p role="alert" className="mt-2 text-xs text-destructive">{connection.error}</p>}
      </div>
      <form className="panel space-y-4 p-5" onSubmit={async event => {
        event.preventDefault(); setPending(true); setError("");
        try {
          const chosen = candidates.find(candidate => candidate.secUid === selected);
          if (chosen) await add(chosen);
          else {
            const result = await api<{ kind: "user" | "search"; creators: DouyinCreator[] }>("/api/douyin/resolve", { url });
            if (result.kind === "user" && result.creators[0]) await add(result.creators[0]);
            else { setCandidates(result.creators); setSelected(""); toast.info("请选择要订阅的抖音博主，再点击添加。"); }
          }
        } catch (error) { setError((error as Error).message); }
        finally { setPending(false); }
      }}>
        <label className="field">抖音博主主页或搜索链接<input required value={url} maxLength={2048} onChange={event => { setUrl(event.target.value); setCandidates([]); setSelected(""); setError(""); }} placeholder="https://www.douyin.com/user/… 或 /search/杨竹筠" autoComplete="off" /></label>
        {!!candidates.length && <fieldset className="space-y-2 rounded-lg border p-3"><legend className="px-2 text-sm font-medium">选择要订阅的博主</legend>{candidates.map(candidate => <label key={candidate.secUid} className="flex cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-accent"><input type="radio" name="douyin-creator" value={candidate.secUid} checked={selected === candidate.secUid} onChange={() => setSelected(candidate.secUid)} /><span className="min-w-0 flex-1"><span className="block text-sm font-medium">{candidate.name || candidate.secUid.slice(-8)}</span><span className="block truncate text-xs text-muted-foreground">{candidate.url}</span></span><a href={candidate.url} target="_blank" rel="noreferrer" aria-label={"查看博主主页：" + candidate.name}><ExternalLink size={14} /></a></label>)}</fieldset>}
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="field">显示名称（选填）<input value={name} maxLength={120} onChange={event => setName(event.target.value)} placeholder="自动获取博主名称" /></label>
          <VideoCategoryPicker value={folder} onChange={setFolder} />
          <label className="field">检查更新间隔<select value={intervalMin} onChange={event => setIntervalMin(Number(event.target.value))}><option value={15}>每 15 分钟</option><option value={60}>每小时</option><option value={360}>每 6 小时</option><option value={1440}>每天</option></select></label>
        </div>
        <HistoryRangeSelect value={historyDays} onChange={setHistoryDays} />
        {error && <p role="alert" className="rounded-lg bg-destructive/5 p-3 text-sm leading-6 text-destructive">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">分批导入，离开页面也会继续；受限时保留进度。作品的可见性取决于抖音。</p><Button type="submit" disabled={pending || !url.trim() || !folder.trim() || (!!candidates.length && !selected)}>{pending ? <RefreshCw className="animate-spin" size={15} /> : <Plus size={15} />}{pending ? "正在处理…" : candidates.length ? "添加并同步作品" : "解析并添加博主"}</Button></div>
      </form>
      <Status loading={!resource.data && resource.loading} error={resource.error} retry={resource.reload} />
      <div className="flex items-center justify-between"><h3 className="text-sm font-medium">已订阅抖音博主 <span className="ml-2 text-muted-foreground">{resource.creators.length}</span></h3><Button variant="ghost" size="sm" onClick={resource.reload}><RefreshCw size={14} />刷新状态</Button></div>
      {resource.data && !resource.creators.length && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">还没有抖音订阅。添加后可在阅读器中与 B站视频一起浏览。</p>}
      {resource.creators.map(source => <CreatorSettings key={source.id} source={source} reload={resource.reload} />)}
    </section>
  );
}
