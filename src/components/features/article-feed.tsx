"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Bookmark,
  Check,
  Clock,
  Folder,
  Plus,
  Rss,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useResource, Status } from "./shared";
import { ArticleBody } from "./reader";
import { useSubscriptionManager } from "./subscription-manager";
import { TimeRangeButtons } from "./time-range";
export type ArticleItem = {
  id: string;
  title: string;
  author: string | null;
  description: string;
  originalUrl: string;
  publishedAt: string | null;
  textStatus: string;
  state: { saved: boolean; later: boolean; readState: string } | null;
  sources: { source: { name: string; id: string } }[];
};
type Page = { items: ArticleItem[]; total: number; pages: number };
type Source = { id: string; name: string; folder: string; type: string };
export function ArticleFeed() {
  const manage = useSubscriptionManager();
  const [q, setQ] = useState(""),
    [search, setSearch] = useState(""),
    [state, setState] = useState("all"),
    [source, setSource] = useState(""),
    [folder, setFolder] = useState(""),
    [page, setPage] = useState(1),
    [days, setDays] = useState("365"),
    [selected, setSelected] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const sources = useResource<Source[]>("/api/sources");
  const query = new URLSearchParams({
    q: search,
    state,
    page: String(page),
    days,
    ...(source ? { sourceId: source } : {}),
    ...(folder ? { folder } : {}),
  });
  const articles = useResource<Page>("/api/articles?" + query);
  const reloadSources = sources.reload,
    reloadArticles = articles.reload;
  useEffect(() => {
    const refresh = () => {
      reloadSources();
      reloadArticles();
    };
    const timer = setInterval(refresh, 15000);
    window.addEventListener("opc:subscriptions-updated", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("opc:subscriptions-updated", refresh);
    };
  }, [reloadSources, reloadArticles]);
  useEffect(() => {
    if (articles.data && page > Math.max(1, articles.data.pages)) {
      const timer = setTimeout(
        () => setPage(Math.max(1, articles.data!.pages)),
        0,
      );
      return () => clearTimeout(timer);
    }
  }, [articles.data, page]);
  const rss = sources.data?.filter((s) => s.type === "rss") ?? [],
    folders = [...new Set(rss.map((s) => s.folder))];
  const current = rss.find((s) => s.id === source);
  const filters = [
    { id: "all", label: "全部文章", icon: Rss },
    { id: "saved", label: "收藏", icon: Bookmark },
    { id: "later", label: "稍后读", icon: Clock },
    { id: "watched", label: "阅读历史", icon: Check },
  ];
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[184px_300px_minmax(0,1fr)]">
      <aside
        aria-label="文章订阅筛选"
        className="hidden self-start rounded-xl border bg-card p-3 xl:block"
      >
        {filters.map((f) => (
          <button
            key={f.id}
            className="creator-nav"
            aria-pressed={state === f.id && !source && !folder}
            onClick={() => {
              setState(f.id);
              setSource("");
              setFolder("");
              setPage(1);
            }}
          >
            <f.icon size={14} />
            {f.label}
          </button>
        ))}
        <div className="mb-2 mt-6 flex items-center justify-between px-2 text-xs text-muted-foreground">
          文章分组
          <button aria-label="添加文章订阅" onClick={() => manage("rss")}>
            <Plus size={14} />
          </button>
        </div>
        {folders.map((group) => (
          <details open key={group} className="mb-2">
            <summary className="cursor-pointer text-xs">
              <span className="inline-flex items-center gap-2 py-2">
                <Folder size={13} />
                {group}
              </span>
            </summary>
            <button
              className="creator-nav"
              onClick={() => {
                setFolder(group);
                setSource("");
                setPage(1);
              }}
            >
              整个分组
            </button>
            {rss
              .filter((s) => s.folder === group)
              .map((s) => (
                <button
                  key={s.id}
                  className="creator-nav"
                  aria-pressed={source === s.id}
                  onClick={() => {
                    setSource(s.id);
                    setFolder("");
                    setPage(1);
                  }}
                >
                  <Rss size={13} />
                  <span className="truncate">{s.name}</span>
                </button>
              ))}
          </details>
        ))}
        <button
          className="creator-nav mt-4 text-primary"
          onClick={() => manage("rss")}
        >
          <Plus size={14} />
          添加文章来源
        </button>
      </aside>
      <section className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h1 className="text-lg font-semibold">
            {current?.name ||
              folder ||
              filters.find((f) => f.id === state)?.label ||
              "文章"}
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {articles.data?.total ?? "—"}
            </span>
          </h1>
          <Button
            size="icon"
            variant="ghost"
            aria-label="添加 RSS 来源"
            onClick={() => manage("rss")}
          >
            <Plus size={16} />
          </Button>
        </div>
        <label className="field">
          <span className="sr-only">搜索文章</span>
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-3.5 text-muted-foreground"
            />
            <input
              className="!pl-9"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="搜索文章…"
            />
          </div>
        </label>
        <div className="my-3 grid grid-cols-2 gap-2">
          <label className="field">
            <span className="sr-only">文章状态</span>
            <select
              value={state}
              onChange={(e) => {
                setState(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">全部文章</option>
              <option value="unread">未读</option>
              <option value="saved">收藏</option>
              <option value="later">稍后读</option>
              <option value="watched">阅读历史</option>
            </select>
          </label>
          <label className="field">
            <span className="sr-only">文章来源</span>
            <select
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setFolder("");
                setPage(1);
              }}
            >
              <option value="">全部来源</option>
              {rss.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <TimeRangeButtons value={days} saved={state === "saved"} onChange={value=>{setDays(value);setPage(1);setSelected("");}} />
        <Status
          loading={!articles.data && articles.loading}
          error={articles.error}
          retry={articles.reload}
        />
        <div className="space-y-1 lg:max-h-[calc(100dvh-360px)] lg:overflow-y-auto">
          {articles.data?.items.map((item) => (
            <Link
              key={item.id}
              href={"/items/" + item.id + "?from=articles"}
              onClick={(event) => {
                if (window.matchMedia("(min-width:1024px)").matches) {
                  event.preventDefault();
                  setSelected(item.id);
                }
              }}
              className={
                "block rounded-lg border p-3 transition-colors hover:bg-accent/50 " +
                (selected === item.id
                  ? "border-primary/30 bg-accent/50"
                  : "border-transparent")
              }
            >
              <p className="mb-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                {item.state?.readState !== "read" && (
                  <span className="size-1.5 rounded-full bg-primary" />
                )}
                {item.sources[0]?.source.name || item.author || "文章"}
                {item.state?.saved && <Bookmark size={11} />}
              </p>
              <h2 className="line-clamp-2 text-sm font-medium leading-6">
                {item.title}
              </h2>
              <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                {item.description}
              </p>
            </Link>
          ))}
        </div>
        {articles.data?.total === 0 && (
          <div className="py-12 text-center text-sm text-muted-foreground">
            还没有符合条件的文章。
            <button
              className="mt-3 block w-full text-primary"
              onClick={() => manage("rss")}
            >
              添加文章订阅
            </button>
          </div>
        )}
        {!!articles.data?.pages && (
          <nav
            aria-label="文章分页"
            className="mt-3 flex items-center justify-between gap-2 text-xs"
          >
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              上一页
            </Button>
            <span>
              {page} / {articles.data.pages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= articles.data.pages}
              onClick={() => setPage(page + 1)}
            >
              下一页
            </Button>
          </nav>
        )}
      </section>
      <section className="hidden min-w-0 rounded-xl border bg-card p-5 lg:block">
        {selected ? (
          <ArticleBody key={selected} id={selected} changed={articles.reload} />
        ) : (
          <div className="grid min-h-[420px] place-items-center text-sm text-muted-foreground">
            在左侧选择一篇文章开始阅读
          </div>
        )}
      </section>
    </div>
  );
}
