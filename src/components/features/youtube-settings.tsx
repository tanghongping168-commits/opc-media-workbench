"use client";
import { useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client-api";
import { CreatorSettings, useCreators } from "./bilibili-settings";
import { HistoryRangeSelect } from "./time-range";
import { VideoCategoryPicker } from "./video-category-picker";
import type { YoutubeSection } from "@/contracts/youtube";
import { YoutubeSectionPicker } from "./youtube-section-picker";
import { Status } from "./shared";

export function YoutubeSubscriptions() {
  const resource = useCreators("youtube");
  const [url, setUrl] = useState(""), [name, setName] = useState(""), [folder, setFolder] = useState("未分类"), [intervalMin, setIntervalMin] = useState(60), [historyDays, setHistoryDays] = useState(365);
  const [sections, setSections] = useState<YoutubeSection[]>(["videos"]);
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  return <section id="youtube-subscriptions" className="space-y-4">
    <div><h2 className="section-heading">YouTube 订阅</h2><p className="mt-1 text-sm text-muted-foreground">粘贴频道主页，选择需要同步的栏目，默认仅获取视频，无需登录或填写 API 密钥。</p></div>
    <form className="panel space-y-4 p-5" onSubmit={async event => {
      event.preventDefault(); setPending(true); setError("");
      try {
        const result = await api<{ paused: boolean }>("/api/youtube/subscriptions", { url, name, folder, intervalMin, historyDays, youtubeSections: sections });
        setUrl(""); setName(""); await resource.reload(); window.dispatchEvent(new Event("opc:subscriptions-updated"));
        toast.success(result.paused ? "此频道已订阅，目前已暂停" : "频道已添加，正在分批同步公开视频");
      } catch (error) { setError((error as Error).message); } finally { setPending(false); }
    }}>
      <label className="field">YouTube 频道主页<input required type="url" value={url} maxLength={2048} onChange={event => setUrl(event.target.value)} placeholder="https://www.youtube.com/@Notorious_3cm/featured" /></label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="field">显示名称（选填）<input value={name} maxLength={120} onChange={event => setName(event.target.value)} placeholder="自动获取频道名称" /></label>
        <VideoCategoryPicker value={folder} onChange={setFolder} />
        <label className="field">检查更新间隔<select value={intervalMin} onChange={event => setIntervalMin(Number(event.target.value))}><option value={15}>每 15 分钟</option><option value={60}>每小时</option><option value={360}>每 6 小时</option><option value={1440}>每天</option></select></label>
      </div>
      <YoutubeSectionPicker value={sections} onChange={setSections} />
      <HistoryRangeSelect value={historyDays} onChange={setHistoryDays} />
      <p className="text-xs leading-6 text-muted-foreground">按所选范围导入，默认近 1 年，收藏长期保留。列表相对日期标注为“约”。播放使用 YouTube 播放器，支持其可用画质与字幕；服务器和浏览器均需要能访问 YouTube。</p>
      {error && <p role="alert" className="rounded-lg bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={pending || !url.trim() || !sections.length}>{pending ? <RefreshCw size={15} className="animate-spin" /> : <Plus size={15} />}{pending ? "正在识别频道…" : "添加并同步频道"}</Button>
    </form>
    <Status loading={!resource.data && resource.loading} error={resource.error} retry={resource.reload} />
    <div className="flex items-center justify-between"><h3 className="text-sm font-medium">已订阅 YouTube 频道 · {resource.creators.length}</h3><Button variant="ghost" size="sm" onClick={resource.reload}><RefreshCw size={14} />刷新状态</Button></div>
    {resource.data && !resource.creators.length && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">还没有 YouTube 订阅，添加频道后就能在阅读器集中查看。</p>}
    {resource.creators.map(source => <CreatorSettings key={source.id} source={source} reload={resource.reload} />)}
  </section>;
}
