"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Download, ExternalLink, Link2, Search } from "lucide-react";
import { toast } from "sonner";
import { timestamp } from "@/contracts/transcript";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client-api";
import { contentHref } from "@/lib/content-navigation";
import { Status, useResource } from "./shared";

type Item = { id: string; title: string; type: "article" | "video" | "post"; platform: string; originalUrl: string; author?: string | null; textStatus?: string };
type Excerpt = { id: string; topic: string; quote: string; blockId: string | null; seconds: number | null; version: { id: string; item: Item } };
const typeNames = { article: "文章", video: "视频", post: "贴文" };
const platformNames: Record<string, string> = { bilibili: "B站", douyin: "抖音", youtube: "YouTube", weibo: "微博", x: "X", rss: "RSS", web: "网页" };

export function LibraryPage() {
  const [view, setView] = useState<"items" | "excerpts">("items");
  const [type, setType] = useState("");
  const [topic, setTopic] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const params = new URLSearchParams({ view, q: query, page: String(page), ...(view === "items" ? { type } : { topic }) });
  const result = useResource<{ items?: Item[]; excerpts?: Excerpt[]; topics?: string[]; pages: number }>("/api/library?" + params);

  async function saveLink(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaveError("");
    try {
      await api("/api/items", { url: url.trim(), library: true });
      setUrl("");
      setView("items");
      setSearch("");
      setQuery("");
      setType("");
      setPage(1);
      void result.reload();
      toast.success("链接已保存在资料库");
    } catch (error) {
      setSaveError((error as Error).message);
    } finally { setSaving(false); }
  }

  const exportParams = new URLSearchParams(params);
  exportParams.set("download", "markdown");
  const items = result.data?.items || [];
  const excerpts = result.data?.excerpts || [];
  return <div className="mx-auto max-w-5xl space-y-6 pb-12">
    <header className="border-b pb-4"><h1 className="page-heading">资料库</h1></header>
    <form onSubmit={saveLink} className="panel space-y-2 p-4">
      <label htmlFor="library-url" className="text-sm font-medium">保存链接</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" id="library-url" value={url} onChange={event => setUrl(event.target.value)} type="url" placeholder="粘贴文章或内容链接" required maxLength={2048} />
        <Button type="submit" disabled={saving}><Link2 size={16} />{saving ? "正在保存…" : "保存链接"}</Button>
      </div>
      {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
    </form>
    <div className="flex flex-wrap items-center gap-2" aria-label="资料库视图" role="group">
      <Button variant={view === "items" ? "default" : "outline"} aria-pressed={view === "items"} onClick={() => { setView("items"); setPage(1); }}>保留内容</Button>
      <Button variant={view === "excerpts" ? "default" : "outline"} aria-pressed={view === "excerpts"} onClick={() => { setView("excerpts"); setPage(1); }}>专题摘录</Button>
    </div>
    <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); setQuery(search); setPage(1); }}>
      <input aria-label="搜索资料库" className="min-w-40 flex-1 rounded-md border bg-background px-3 py-2 text-sm" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索标题或文字" maxLength={120} />
      <Button type="submit" variant="outline"><Search size={15} />搜索</Button>
      {view === "items" ? <select className="rounded-md border bg-background px-3 text-sm" aria-label="内容类型" value={type} onChange={event => { setType(event.target.value); setPage(1); }}>
        <option value="">全部类型</option><option value="article">文章</option><option value="video">视频</option><option value="post">贴文</option>
      </select> : <>
        <select className="rounded-md border bg-background px-3 text-sm" aria-label="专题" value={topic} onChange={event => { setTopic(event.target.value); setPage(1); }}><option value="">全部专题</option>{result.data?.topics?.map(name => <option key={name}>{name}</option>)}</select>
        <Button asChild variant="outline"><a href={"/api/library?" + exportParams}><Download size={15} />导出 Markdown</a></Button>
      </>}
    </form>
    <Status loading={result.loading} error={result.error} retry={result.reload} />
    {view === "items" && items.length > 0 && <ul className="divide-y rounded-xl border bg-card">{items.map(item => <li className="flex flex-wrap items-center justify-between gap-3 p-4" key={item.id}>
      <div className="min-w-0"><Link href={contentHref(item.id)} className="break-words font-medium hover:text-primary hover:underline">{item.title}</Link><p className="mt-1 text-xs text-muted-foreground">{[typeNames[item.type], platformNames[item.platform] || item.platform, item.author, item.type === "article" && item.textStatus === "pending" ? "等待提取正文" : null].filter(Boolean).join(" · ")}</p></div>
      <div className="flex flex-wrap gap-1"><Button variant="ghost" size="sm" asChild><a href={"/api/library?item=" + encodeURIComponent(item.id)}><Download size={14} />Markdown</a></Button><Button variant="ghost" size="sm" asChild><a href={item.originalUrl} target="_blank" rel="noreferrer">原链接<ExternalLink size={14} /></a></Button></div>
    </li>)}</ul>}
    {view === "excerpts" && excerpts.length > 0 && <ul className="divide-y rounded-xl border bg-card">{excerpts.map(row => <li className="space-y-2 p-4" key={row.id}>
      <p className="text-xs font-medium text-primary">{row.topic}</p>
      <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-3 text-sm leading-7">{row.quote}</blockquote>
      <Link href={contentHref(row.version.item.id, { version: row.version.id, paragraph: row.blockId ?? undefined, seconds: row.seconds ?? undefined })} className="text-sm text-muted-foreground hover:text-primary hover:underline">{row.version.item.title}{row.seconds == null ? "" : " · " + timestamp(row.seconds)}</Link>
    </li>)}</ul>}
    {!result.loading && !result.error && !items.length && !excerpts.length && <p className="rounded-xl border p-6 text-sm text-muted-foreground">{query ? "没有匹配的资料。" : view === "items" ? "保存链接，或从阅读器将内容加入资料库。" : "在文章或逐字稿中点击「摘录」即可保存片段。"}</p>}
    {(result.data?.pages ?? 0) > 1 && <div className="flex items-center gap-3"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button><span className="text-sm text-muted-foreground">第 {page} / {result.data?.pages} 页</span><Button variant="outline" disabled={page >= (result.data?.pages ?? 0)} onClick={() => setPage(page + 1)}>下一页</Button></div>}
  </div>;
}
