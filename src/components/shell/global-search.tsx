"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ContentSearchHit } from "@/contracts/search";
import {
  Command,
  CommandInput,
  CommandList,
  CommandGroup,
  CommandItem,
  CommandEmpty,
} from "@/components/ui/command";
export function GlobalSearch({
  close,
  navigation,
}: {
  close: () => void;
  navigation: { href: string; label: string }[];
}) {
  const [query, setQuery] = useState(""),
    [state, setState] = useState<{
      query: string;
      items?: ContentSearchHit[];
      error?: string;
    }>({ query: "" }),
    router = useRouter(),
    term = query.trim();
  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          "/api/search?q=" + encodeURIComponent(term),
          { signal: controller.signal },
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || "搜索失败");
        if (!controller.signal.aborted)
          setState({ query: term, items: result.items });
      } catch (error) {
        if (!controller.signal.aborted)
          setState({ query: term, error: (error as Error).message });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term]);
  const current = state.query === term ? state : null;
  function go(href: string) {
    close();
    router.push(href);
  }
  return (
    <Command shouldFilter={false}>
      <CommandInput
        aria-label="搜索文章、视频和贴文"
        placeholder="搜索标题、博主、正文或逐字稿…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        {!term ? (
          <CommandGroup heading="前往">
            {navigation.map((item) => (
              <CommandItem
                key={item.href}
                value={item.href}
                onSelect={() => go(item.href)}
              >
                {item.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : (
          <>
            {!current?.items && !current?.error && (
              <p role="status" className="p-5 text-sm text-muted-foreground">
                正在搜索…
              </p>
            )}
            {current?.error && (
              <p role="alert" className="p-5 text-sm text-destructive">
                {current.error}
              </p>
            )}
            {current?.items && <CommandEmpty>没有找到匹配内容</CommandEmpty>}
            {current?.items?.map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                onSelect={() => go(item.href)}
              >
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded border px-1.5 py-0.5 text-xs text-muted-foreground">{item.platformLabel}</span>
                    <span className="truncate font-medium">{item.title}</span>
                  </span>
                  {item.preview && <span className="block truncate text-xs text-muted-foreground">{item.preview}</span>}
                  {item.match && <span className="line-clamp-2 break-words text-xs leading-5 text-muted-foreground">
                    {item.match.before}<mark className="rounded bg-primary/15 px-0.5 text-foreground">{item.match.text}</mark>{item.match.after}
                  </span>}
                </span>
              </CommandItem>
            ))}
          </>
        )}
      </CommandList>
    </Command>
  );
}
