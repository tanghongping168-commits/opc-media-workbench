"use client";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export function useResource<T>(path: string) {
  const sequence = useRef(0);
  const currentPath = useRef(path);
  const [state, setState] = useState<{
    path: string;
    data: T | null;
    error: string;
    loading: boolean;
  }>({ path, data: null, error: "", loading: true });
  const load = useCallback(async () => {
    // A mutation may finish after filters changed; refresh the currently visible query.
    const target = currentPath.current;
    const request = ++sequence.current;
    setState((previous) => ({ ...previous, loading: true, error: "" }));
    try {
      const result = await api<T>(target);
      if (request === sequence.current && currentPath.current === target)
        setState({ path: target, data: result, error: "", loading: false });
    } catch (e) {
      if (request === sequence.current && currentPath.current === target)
        setState((previous) => ({
          ...previous,
          path: target,
          error: (e as Error).message,
          loading: false,
        }));
    }
  }, []);
  useEffect(() => {
    currentPath.current = path;
    let active = true;
    const request = ++sequence.current;
    api<T>(path)
      .then((data) => {
        if (active && request === sequence.current)
          setState({ path, data, error: "", loading: false });
      })
      .catch((e) => {
        if (active && request === sequence.current)
          setState({ path, data: null, error: e.message, loading: false });
      });
    return () => {
      active = false;
    };
  }, [path]);
  return {
    data: state.path === path ? state.data : null,
    error: state.path === path ? state.error : "",
    loading: state.path !== path || state.loading,
    reload: load,
  };
}
export function Status({
  loading,
  error,
  retry,
}: {
  loading: boolean;
  error: string;
  retry: () => void;
}) {
  if (error)
    return (
      <div role="alert" className="panel my-4 p-4">
        <p>{error}</p>
        <Button variant="outline" onClick={retry}>
          重试
        </Button>
      </div>
    );
  return loading ? (
    <p role="status" className="my-4 muted">
      正在读取…
    </p>
  ) : null;
}
export function Action({
  children,
  run,
  onDone,
  disabled = false,
}: {
  children: React.ReactNode;
  run: () => Promise<unknown>;
  onDone?: () => void;
  disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending || disabled}
      onClick={async () => {
        setPending(true);
        try {
          await run();
          onDone?.();
        } catch (e) {
          toast.error((e as Error).message);
        } finally {
          setPending(false);
        }
      }}
    >
      {pending ? "处理中…" : children}
    </Button>
  );
}
export const stamp = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString("zh-CN") : "—";
