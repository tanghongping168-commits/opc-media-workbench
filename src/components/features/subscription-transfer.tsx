"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { TransferFormat, TransferRow } from "@/contracts/subscription-transfer";
import { api } from "@/lib/client-api";
import { readSubscriptionFile } from "@/lib/subscription-file";

type Selection = { format: TransferFormat; entries: unknown[]; filename: string };
const endpoint = "/api/subscriptions/transfer";
const rowState = { ready: "待导入", imported: "已导入", duplicate: "已跳过", invalid: "无效" };

export function SubscriptionTransfer() {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [pending, setPending] = useState<"preview" | "import" | null>(null);
  const [error, setError] = useState("");
  const totals = rows.reduce((counts, row) => ({ ...counts, [row.state]: counts[row.state] + 1 }), { ready: 0, imported: 0, duplicate: 0, invalid: 0 });

  async function preview(file: File) {
    setSelection(null);
    setRows([]);
    setError("");
    setPending("preview");
    try {
      const data = await readSubscriptionFile(file);
      const result = await api<{ rows: TransferRow[] }>(endpoint, { ...data, mode: "preview" });
      setSelection({ ...data, filename: file.name });
      setRows(result.rows);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setPending(null);
    }
  }

  async function importFile() {
    if (!selection) return;
    setError("");
    setPending("import");
    try {
      const result = await api<{ rows: TransferRow[] }>(endpoint, { format: selection.format, entries: selection.entries, mode: "import" });
      setRows(result.rows);
      if (result.rows.some(row => row.state === "imported")) window.dispatchEvent(new Event("opc:subscriptions-updated"));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setPending(null);
    }
  }

  return <section className="panel max-w-4xl space-y-5 p-5 sm:p-6">
    <div className="space-y-2">
      <h2 className="section-heading">订阅导入与导出</h2>
      <p className="text-sm text-muted-foreground">文章订阅使用 OPML。视频和贴文订阅使用 OPC JSON，保留博主分类、刷新频率和采集选项。</p>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline"><a href={endpoint + "?format=opml"} download>导出文章订阅（OPML）</a></Button>
      <Button asChild variant="outline"><a href={endpoint + "?format=json"} download>导出视频与贴文订阅（JSON）</a></Button>
    </div>
    <div className="space-y-3 border-t pt-4">
      <label className="field">
        选择订阅文件
        <input type="file" accept=".opml,.xml,.json" disabled={pending !== null} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void preview(file);
        }} />
      </label>
      {pending === "preview" && <p role="status" className="text-sm text-muted-foreground">正在检查订阅文件…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
    {selection && <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="break-all text-sm font-medium">{selection.filename}</p>
          <p role="status" className="text-sm text-muted-foreground">
            {rows.length ? `${totals.ready} 条待导入 · ${totals.imported} 条已导入 · ${totals.duplicate} 条已跳过 · ${totals.invalid} 条无效` : "文件中没有订阅。"}
          </p>
        </div>
        {totals.ready > 0 && <Button type="button" onClick={() => void importFile()} disabled={pending !== null}>
          {pending === "import" ? "正在导入…" : `导入 ${totals.ready} 条订阅`}
        </Button>}
      </div>
      {rows.length > 0 && <ul className="max-h-80 divide-y overflow-y-auto rounded-md border" aria-label="订阅导入明细">
        {rows.map(row => <li key={row.line} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
          <div className="min-w-0 flex-1">
            {row.state === "invalid" ? <p className="font-medium">第 {row.line} 条订阅</p> : <>
              <p className="break-words font-medium">{row.name} · {row.folder}</p>
              <p className="break-all text-xs text-muted-foreground">{row.url}</p>
              {row.state !== "duplicate" && <p className="text-xs text-muted-foreground">
                {row.paused ? "已暂停" : `每 ${row.intervalMin} 分钟刷新`}
              </p>}
            </>}
            {row.message && <p className="mt-1 text-xs text-muted-foreground">{row.message}</p>}
          </div>
          <span className={row.state === "invalid" ? "text-destructive" : "text-muted-foreground"}>{rowState[row.state]}</span>
        </li>)}
      </ul>}
    </div>}
  </section>;
}
