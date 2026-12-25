"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Bookmark, Check, Clock, ExternalLink } from "lucide-react";
import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import type { VideoView } from "@/contracts/bilibili";
import type { XPostView } from "@/contracts/x";
import { Action, Status, useResource } from "./shared";
import { JobProgress } from "./job-progress";
import { VideoPlayer } from "./bilibili-reader";
import { PostDetail } from "./x-dynamics-feed";
import { AddExcerpt, KeepInLibrary } from "./add-excerpt";
type Item = VideoView & {
  type: string;
  textStatus: string;
  post?: XPostView | null;
  version: { id: string; blocks: { id: string; text: string }[] } | null;
};
export function Reader({ id }: { id: string }) {
  const params = useSearchParams();
  const start = params.get("t");
  const time = start?.trim() ? Number(start) : NaN;
  const initialTime = Number.isFinite(time) && time >= 0 ? time : undefined;
  return (
    <div className="space-y-5">
      <Button asChild variant="ghost">
        <Link href={params.get("from") === "articles" ? "/feed?view=articles" : "/feed"}>
          <ArrowLeft size={15} />
          回到阅读器
        </Link>
      </Button>
      <ArticleBody
        key={id + ":" + (initialTime ?? "")}
        id={id}
        version={params.get("version") ?? undefined}
        paragraph={params.get("paragraph") ?? undefined}
        initialTime={initialTime}
      />
    </div>
  );
}
export function ArticleBody({
  id,
  changed,
  version,
  paragraph,
  initialTime,
}: {
  id: string;
  changed?: () => void;
  version?: string;
  paragraph?: string;
  initialTime?: number;
}) {
  const itemPath = "/api/items/" + encodeURIComponent(id);
  const resource = useResource<Item>(itemPath + (version ? "?version=" + encodeURIComponent(version) : "")),
    preferences = useResource<{ readerWidth: number }>("/api/preferences");
  const [job, setJob] = useState<string | null>(null),
    [error, setError] = useState(""),
    [videoOpen, setVideoOpen] = useState(true);
  const attempted = useRef(false),
    marked = useRef(false);
  const paragraphTarget = useRef<HTMLParagraphElement>(null);
  const item = resource.data;
  const itemType = item?.type,
    versionId = item?.version?.id;
  useEffect(() => {
    if (paragraph && versionId) paragraphTarget.current?.scrollIntoView({ block: "center" });
  }, [paragraph, versionId]);
  const reloadItem = resource.reload;
  useEffect(() => {
    if (itemType !== "article" || versionId || attempted.current)
      return;
    attempted.current = true;
    let active = true;
    api<{ id: string }>("/api/items/" + id + "/extract", {})
      .then((result) => {
        if (active) setJob(result.id);
      })
      .catch((error) => {
        if (active) setError(error.message);
      });
    return () => {
      active = false;
    };
  }, [itemType, versionId, id]);
  useEffect(() => {
    if (item?.type !== "article" || !item.version || marked.current || item.state?.readState === "read")
      return;
    marked.current = true;
    api("/api/items/" + id + "/state", { readState: "read" }, "PATCH")
      .then(() => { reloadItem(); changed?.(); })
      .catch(() => {
        marked.current = false;
      });
  }, [id, item, changed, reloadItem]);
  async function change(patch: object) {
    await api("/api/items/" + id + "/state", patch, "PATCH");
    await resource.reload();
    changed?.();
  }
  if (!item)
    return (
      <Status
        loading={resource.loading}
        error={resource.error}
        retry={resource.reload}
      />
    );
  if (item.type === "video")
    return (
      <>
        <h1 className="page-heading">{item.title}</h1>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setVideoOpen(true)}>打开站内播放器</Button>
          <KeepInLibrary itemId={id} initiallyKept={!!item.libraryAt} />
        </div>
        <VideoPlayer
          item={videoOpen ? item : null}
          close={() => setVideoOpen(false)}
          change={async (target, patch) => {
            if (target.id === id) await change(patch);
            else await api("/api/items/" + encodeURIComponent(target.id) + "/state", patch, "PATCH");
          }}
          initialTime={initialTime}
          transcriptVersion={initialTime === undefined ? undefined : version}
        />
      </>
    );
  if (item.type === "post" && item.post)
    return (
      <div className="space-y-4">
        <KeepInLibrary itemId={id} initiallyKept={!!item.libraryAt} />
        <PostDetail post={item.post} change={change} />
      </div>
    );
  return (
    <article className="min-w-0 space-y-5">
      <header>
        <h1 className="text-xl font-semibold leading-8">{item.title}</h1>
        <p className="mt-2 text-xs text-muted-foreground">
          {item.sources[0]?.source.name || item.author || "文章"}
          {item.publishedAt &&
            " · " + new Date(item.publishedAt).toLocaleDateString("zh-CN")}
        </p>
      </header>
      <div className="flex flex-wrap gap-2 border-b pb-4">
        <KeepInLibrary itemId={id} initiallyKept={!!item.libraryAt} />
        <Action run={() => change({ saved: !item.state?.saved })}>
          <Bookmark size={14} />
          {item.state?.saved ? "取消收藏" : "收藏"}
        </Action>
        <Action run={() => change({ later: !item.state?.later })}>
          <Clock size={14} />
          {item.state?.later ? "移出稍后读" : "稍后读"}
        </Action>
        <Action
          run={() =>
            change({
              readState: item.state?.readState === "read" ? "unread" : "read",
            })
          }
        >
          <Check size={14} />
          {item.state?.readState === "read" ? "标为未读" : "标为已读"}
        </Action>
        <Button size="sm" variant="ghost" asChild>
          <a href={item.originalUrl} target="_blank" rel="noreferrer">
            原文
            <ExternalLink size={13} />
          </a>
        </Button>
      </div>
      {job && <JobProgress id={job} finished={resource.reload} />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {item.version ? (
        <div
          className="reader mx-auto"
          style={{ maxWidth: preferences.data?.readerWidth ?? 720 }}
        >
          {item.version.blocks.map((block) => (
            <div key={block.id} data-excerpt-block={block.id}>
              <p
                ref={block.id === paragraph ? paragraphTarget : undefined}
                className={block.id === paragraph ? "rounded bg-primary/10" : undefined}
              >{block.text}</p>
              <AddExcerpt itemId={id} versionId={item.version!.id} blockId={block.id} text={block.text} />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm leading-7 text-muted-foreground">
            {item.description || "正在准备文章正文。"}
          </p>
          {item.type === "article" && <Action
            run={async () => {
              setError("");
              const result = await api<{ id: string }>(
                "/api/items/" + id + "/extract",
                {},
              );
              setJob(result.id);
            }}
          >
            重新读取正文
          </Action>}
        </div>
      )}
    </article>
  );
}
