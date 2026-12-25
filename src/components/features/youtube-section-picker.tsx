"use client";
import { youtubeSectionOptions, type YoutubeSection } from "@/contracts/youtube";

export function YoutubeSectionPicker({ value, onChange }: { value: YoutubeSection[]; onChange: (value: YoutubeSection[]) => void }) {
  return <fieldset className="space-y-2 sm:col-span-3">
    <legend className="text-sm font-medium">获取栏目（可多选）</legend>
    <div className="flex flex-wrap gap-2">{youtubeSectionOptions.map(option => <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border bg-background px-4 text-sm has-[:checked]:border-primary/60 has-[:checked]:bg-primary/5"><input type="checkbox" checked={value.includes(option.id)} onChange={event => onChange(event.target.checked ? [...value, option.id] : value.filter(id => id !== option.id))} />{option.label}</label>)}</div>
    {!value.length && <p role="alert" className="text-xs text-destructive">请至少选择一个栏目。</p>}
    <p className="text-xs leading-6 text-muted-foreground">默认仅获取视频，可组合选择。修改后按新栏目重新扫描，已经获取的视频和收藏保留。</p>
  </fieldset>;
}
