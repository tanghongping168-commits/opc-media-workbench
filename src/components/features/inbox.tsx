"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Pin, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api } from "@/lib/client-api";
import { contentHref } from "@/lib/content-navigation";
import {
  inboxContentTypes, inboxRuleKinds, MAX_INBOX_SETTINGS,
  type InboxBatch, type InboxFilter, type InboxPageData, type InboxSettings, type InboxSettingsChange, type InboxSource,
} from "@/contracts/inbox";
import { Status, stamp, useResource } from "./shared";

const contentLabels: Record<string, string> = { article: "文章", video: "视频", post: "贴文" };
const platformLabels = new Map(Object.entries({ rss: "RSS", bilibili: "B站", douyin: "抖音", youtube: "YouTube", x: "X", weibo: "微博", web: "网页" }));
const ruleLabels = { foldTitle: "标题含关键词时折叠", pinAuthor: "作者含关键词时优先显示" };
const batchLabels = { read: "标为已读", unread: "标为未读", addLater: "加入待看", removeLater: "移出待看" };

export function InboxPage() {
  const [filter, setFilter] = useState<InboxFilter>({ queue: "later" });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [filterName, setFilterName] = useState("");
  const [batchPending, setBatchPending] = useState(false);
  const [settingsPending, setSettingsPending] = useState(false);
  const query = new URLSearchParams({ queue: filter.queue, page: String(page), showFolded: filter.showFolded ? "1" : "0" });
  if (filter.type) query.set("type", filter.type);
  if (filter.sourceId) query.set("sourceId", filter.sourceId);

  const results = useResource<InboxPageData>(`/api/inbox?${query}`);
  const preferences = useResource<InboxSettings & { sources: InboxSource[] }>("/api/inbox/preferences");
  const items = results.data?.items ?? [];
  const activeIds = items.filter((item) => selected.includes(item.id)).map((item) => item.id);
  const allSelected = items.length > 0 && activeIds.length === items.length;
  const sources = preferences.data?.sources ?? [];
  const filters = preferences.data?.filters ?? [];
  const actions: InboxBatch["action"][] = ["read", "unread", filter.queue === "later" ? "removeLater" : "addLater"];

  function changePage(nextPage: number) {
    setPage(nextPage);
    setSelected([]);
  }

  function changeFilter(nextFilter: InboxFilter) {
    setFilter(nextFilter);
    changePage(1);
  }

  async function updateSettings(change: InboxSettingsChange) {
    setSettingsPending(true);
    try {
      await api("/api/inbox/preferences", change, "PATCH");
      preferences.reload();
      if (change.action !== "saveFilter" && change.action !== "removeFilter") {
        changePage(1);
        results.reload();
      }
      return true;
    } catch (error) {
      toast.error((error as Error).message);
      return false;
    } finally {
      setSettingsPending(false);
    }
  }

  async function saveFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await updateSettings({ action: "saveFilter", name: filterName, filter })) {
      setFilterName("");
      toast.success("已保存筛选");
    }
  }

  async function applyBatch(action: InboxBatch["action"]) {
    if (!activeIds.length) return;
    setBatchPending(true);
    try {
      const result = await api<{ updated: number }>("/api/inbox", { ids: activeIds, action }, "PATCH");
      toast.success(`已更新 ${result.updated} 条内容`);
      changePage(1);
      results.reload();
    } catch (error) {
      toast.error((error as Error).message);
      setSelected([]);
      results.reload();
    } finally {
      setBatchPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-10">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-5">
        <h1 className="text-3xl font-semibold tracking-tight">待看</h1>
        {preferences.data && <InboxRules rules={preferences.data.rules} pending={settingsPending} update={updateSettings} />}
      </header>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="待看范围">
          <Button variant={filter.queue === "later" ? "default" : "outline"} size="sm" aria-pressed={filter.queue === "later"} onClick={() => changeFilter({ ...filter, queue: "later" })}>稍后读 / 看</Button>
          <Button variant={filter.queue === "unread" ? "default" : "outline"} size="sm" aria-pressed={filter.queue === "unread"} onClick={() => changeFilter({ ...filter, queue: "unread" })}>未读 / 未看</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="field">
            内容类型
            <select value={filter.type ?? ""} onChange={(event) => {
              const type = inboxContentTypes.find((value) => value === event.target.value);
              changeFilter({ ...filter, type });
            }}>
              <option value="">全部类型</option>
              {inboxContentTypes.map((type) => <option value={type} key={type}>{contentLabels[type]}</option>)}
            </select>
          </label>
          <label className="field min-w-0">
            内容来源
            <select className="min-w-0" disabled={preferences.loading || !!preferences.error} value={filter.sourceId ?? ""} onChange={(event) => changeFilter({ ...filter, sourceId: event.target.value || undefined })}>
              <option value="">全部来源</option>
              {filter.sourceId && !sources.some((source) => source.id === filter.sourceId) && <option value={filter.sourceId}>已移除的来源</option>}
              {sources.map((source) => <option value={source.id} key={source.id}>{source.name} · {platformLabels.get(source.type) ?? source.type}</option>)}
            </select>
          </label>
        </div>
        <Status loading={false} error={preferences.error} retry={preferences.reload} />
        {preferences.data && (
          <div className="flex flex-wrap items-center gap-2">
            {filters.map((entry) => (
              <div key={entry.id} className="inline-flex max-w-full items-center rounded-lg border bg-card">
                <button type="button" className="min-h-9 truncate rounded-l-lg px-2.5 text-sm hover:bg-accent" onClick={() => changeFilter(entry.filter)}>{entry.name}</button>
                <Button type="button" variant="ghost" size="icon-sm" disabled={settingsPending} aria-label={`删除筛选 ${entry.name}`} onClick={() => void updateSettings({ action: "removeFilter", id: entry.id })}><X /></Button>
              </div>
            ))}
            <form className="flex min-w-0 items-center gap-2" onSubmit={saveFilter}>
              <Input className="h-9 min-w-0" value={filterName} onChange={(event) => setFilterName(event.target.value)} aria-label="筛选名称" placeholder="筛选名称" maxLength={60} required />
              <Button type="submit" size="sm" variant="outline" disabled={settingsPending || !filterName.trim()}>保存当前筛选</Button>
            </form>
          </div>
        )}
      </div>

      <section className="panel overflow-hidden" aria-label="待看内容">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allSelected} disabled={!items.length || results.loading || batchPending} onChange={() => setSelected(allSelected ? [] : items.map((item) => item.id))} />
            全选本页
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((action) => <Button key={action} size="sm" variant="outline" disabled={!activeIds.length || results.loading || batchPending} onClick={() => void applyBatch(action)}>{batchLabels[action]}</Button>)}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-muted-foreground">
          <span aria-live="polite">{results.data ? `共 ${results.data.total} 条` : ""}{activeIds.length > 0 && ` · 已选 ${activeIds.length} 条`}</span>
          {!!results.data?.foldedCount && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={!!filter.showFolded} onChange={(event) => changeFilter({ ...filter, showFolded: event.target.checked })} />
              显示已折叠（{results.data.foldedCount}）
            </label>
          )}
        </div>
        <div className="px-4"><Status loading={results.loading} error={results.error} retry={results.reload} /></div>
        {!items.length && !results.loading && !results.error && <p className="px-4 pb-5 text-sm text-muted-foreground">当前筛选下没有内容。</p>}
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 px-4 py-3">
              <input className="mt-1 shrink-0" type="checkbox" aria-label={`选择 ${item.title}`} checked={selected.includes(item.id)} disabled={batchPending} onChange={(event) => {
                setSelected(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id));
              }} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  {item.pinned && <span className="inline-flex shrink-0 items-center text-primary" title="作者优先"><Pin size={13} aria-label="作者优先" /></span>}
                  <Link className="min-w-0 break-words font-medium hover:text-primary hover:underline" href={contentHref(item.id)}>{item.title}</Link>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{contentLabels[item.type]} · {platformLabels.get(item.platform) ?? item.platform}</span>
                  {item.author && <span className="break-all">{item.author}</span>}
                  {item.sourceNames.length > 0 && <span className="break-all">{item.sourceNames.join("、")}</span>}
                  {item.publishedAt && <time dateTime={item.publishedAt}>{stamp(item.publishedAt)}</time>}
                  {item.read && <span>已读 / 已看</span>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
      {results.data && (results.data.pages > 1 || page > 1) && (
        <footer className="flex items-center justify-center gap-3 text-sm text-muted-foreground">
          <Button size="icon-sm" variant="outline" aria-label="上一页" disabled={page <= 1 || results.loading} onClick={() => changePage(page - 1)}><ChevronLeft /></Button>
          <span>第 {page} 页 / 共 {Math.max(1, results.data.pages)} 页</span>
          <Button size="icon-sm" variant="outline" aria-label="下一页" disabled={page >= results.data.pages || results.loading} onClick={() => changePage(page + 1)}><ChevronRight /></Button>
        </footer>
      )}
    </div>
  );
}

function InboxRules({ rules, pending, update }: {
  rules: InboxSettings["rules"];
  pending: boolean;
  update: (change: InboxSettingsChange) => Promise<boolean>;
}) {
  const [kind, setKind] = useState<keyof typeof ruleLabels>("foldTitle");
  const [text, setText] = useState("");
  return (
    <Dialog>
      <DialogTrigger asChild><Button size="sm" variant="outline"><SlidersHorizontal />待看规则</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>待看规则</DialogTitle>
          <DialogDescription>折叠和优先显示只影响待看页。已折叠的内容可随时展开。</DialogDescription>
        </DialogHeader>
        <ul className="divide-y">
          {rules.map((rule) => (
            <li className="flex items-center gap-3 py-2" key={rule.id}>
              <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                <input type="checkbox" checked={rule.enabled} disabled={pending} onChange={(event) => void update({ action: "enableRule", id: rule.id, enabled: event.target.checked })} />
                <span className="break-all">{ruleLabels[rule.kind]} · {rule.text}</span>
              </label>
              <Button size="icon-sm" variant="ghost" aria-label={`删除规则 ${rule.text}`} disabled={pending} onClick={() => void update({ action: "removeRule", id: rule.id })}><X /></Button>
            </li>
          ))}
        </ul>
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault();
          if (await update({ action: "addRule", rule: { kind, text } })) setText("");
        }}>
          <label className="field">
            规则类型
            <select value={kind} onChange={(event) => setKind(inboxRuleKinds.find((value) => value === event.target.value) ?? "foldTitle")}>
              {inboxRuleKinds.map((value) => <option key={value} value={value}>{ruleLabels[value]}</option>)}
            </select>
          </label>
          <label className="field">
            关键词
            <Input value={text} onChange={(event) => setText(event.target.value)} maxLength={120} required />
          </label>
          <Button size="sm" type="submit" disabled={pending || !text.trim() || rules.length >= MAX_INBOX_SETTINGS}>添加规则</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
