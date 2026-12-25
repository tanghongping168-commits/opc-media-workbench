"use client";
import { timeRanges } from "@/contracts/retention";
export function TimeRangeButtons({value,onChange,saved=false}:{value:string;onChange:(value:string)=>void;saved?:boolean}) {
  return <div className="mb-4 space-y-2">
    <div role="group" aria-label="发布时间筛选" className="flex flex-wrap gap-1.5">
      {[...timeRanges,{value:"all",label:"全部保留内容"}].map(range => <button key={range.value} type="button" aria-pressed={value===range.value} onClick={()=>onChange(range.value)} className="rounded-md border px-3 py-1.5 text-xs transition-colors aria-pressed:border-primary/30 aria-pressed:bg-primary/10 aria-pressed:text-primary hover:bg-accent">{range.label}</button>)}
    </div>
    <p className="text-[11px] leading-5 text-muted-foreground">{saved ? "收藏不受时间筛选限制，始终保留。" : "按发布时间筛选；超过 1 年未收藏的内容自动移除，收藏保留。日期未知的内容保留。"}</p>
  </div>;
}
export function HistoryRangeSelect({value,onChange,label="获取范围"}:{value:number;onChange:(value:number)=>void;label?:string}) {
  return <label className="field">{label}<select value={value} onChange={event=>onChange(Number(event.target.value))}>{timeRanges.map(range=><option key={range.value} value={range.value}>{range.label}</option>)}</select></label>;
}
