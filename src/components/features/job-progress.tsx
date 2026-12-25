"use client";
import { useEffect, useEffectEvent, useState } from "react";

import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Action } from "./shared";

type Job = {
  id: string;
  status: string;
  phase: string;
  errorMessage: string | null;
  cancelRequestedAt: string | null;
  result: { counts?: { inserted: number; duplicate: number } } | null;
};
const names: Record<string, string> = {
  queued: "已排队",
  running: "正在处理",
  succeeded: "已完成",
  partial: "部分完成",
  failed: "处理失败",
  cancelled: "已取消",
};
export function JobProgress({
  id,
  finished,
}: {
  id: string;
  finished: () => void;
}) {
  const [state, setState] = useState<{
      id: string;
      job?: Job;
      error?: string;
    } | null>(null),
    [retry, setRetry] = useState(0);
  const completed = useEffectEvent(finished);
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function poll() {
      try {
        const response = await fetch("/api/jobs/" + id, {
          signal: controller.signal,
          cache: "no-store",
        });
        const job = await response.json();
        if (!response.ok)
          throw new Error(job.error?.message || "暂时无法读取任务状态。");
        if (!active) return;
        setState({ id, job });
        if (["queued", "running"].includes(job.status))
          timer = setTimeout(poll, 2500);
        else completed();
      } catch (error) {
        if (active) setState({ id, error: (error as Error).message });
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, retry]);
  const current = state?.id === id ? state : null;
  return (
    <section className="panel my-3 space-y-2 p-3" aria-label="当前后台任务">
      {!current && <p role="status">正在读取任务状态…</p>}
      {current?.error && (
        <>
          <p role="alert">{current.error}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRetry(retry + 1)}
          >
            重新读取状态
          </Button>
        </>
      )}
      {current?.job && (
        <>
          <p role="status">
            {names[current.job.status] ?? current.job.status}
            {current.job.cancelRequestedAt && current.job.status === "running"
              ? " · 正在取消"
              : ""}
          </p>
          {current.job.errorMessage && (
            <p className="text-sm text-destructive">
              {current.job.errorMessage}
            </p>
          )}
          {current.job.result?.counts && (
            <p className="text-xs muted">
              新增 {current.job.result.counts.inserted} · 重复{" "}
              {current.job.result.counts.duplicate}
            </p>
          )}
          {["queued", "running"].includes(current.job.status) && (
            <Action
              disabled={!!current.job.cancelRequestedAt}
              run={() => api("/api/jobs/" + id + "/cancel", {})}
              onDone={() => setRetry(retry + 1)}
            >
              取消本次任务
            </Action>
          )}
        </>
      )}
    </section>
  );
}
