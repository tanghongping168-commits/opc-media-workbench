"use client";
import { useState } from "react";
import { ArrowLeft, FolderCog, Settings2 } from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { useMotionPreference } from "@/components/providers";
import { api } from "@/lib/client-api";
import { Action, Status, useResource } from "./shared";
import { ReaderHome } from "./bilibili-reader";
import { ArticleFeed } from "./article-feed";
import { BiliSubscriptions } from "./bilibili-settings";
import { YoutubeSubscriptions } from "./youtube-settings";
import { DouyinSubscriptions } from "./douyin-settings";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { CategoryManager } from "./category-manager";
import { SubscriptionTransfer } from "./subscription-transfer";
export function FeedPage() {
  return <ReaderHome articleView={<ArticleFeed />} />;
}
export function SettingsPage() {
  const pref = useResource<{ readerWidth: number }>("/api/preferences");
  const { resolvedTheme, setTheme } = useTheme(),
    motion = useMotionPreference();
  return (
    <div className="mx-auto max-w-6xl space-y-7 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-7 pt-2">
        <div><p className="mb-3 text-xs font-medium tracking-widest text-primary">你的阅读空间</p><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">订阅与偏好</h1><p className="mt-3 text-sm text-muted-foreground">整理关注的人，留下值得看的内容。</p></div>
        <Button asChild variant="outline"><Link href="/feed"><ArrowLeft size={15} />回到阅读器</Link></Button>
      </div>
      <Tabs defaultValue="subscriptions"><TabsList aria-label="设置分区" className="!h-auto flex-wrap gap-2 bg-transparent !p-0"><TabsTrigger value="subscriptions" className="settings-tab">订阅管理</TabsTrigger><TabsTrigger value="categories" className="settings-tab"><FolderCog size={16} />分类管理</TabsTrigger><TabsTrigger value="transfer" className="settings-tab">订阅导入与导出</TabsTrigger><TabsTrigger value="preferences" className="settings-tab"><Settings2 size={16} />阅读偏好</TabsTrigger></TabsList>
      <TabsContent value="subscriptions" className="pt-5"><Tabs defaultValue="bilibili"><TabsList aria-label="订阅平台"><TabsTrigger value="bilibili">B站订阅</TabsTrigger><TabsTrigger value="douyin">抖音订阅</TabsTrigger><TabsTrigger value="youtube">YouTube 订阅</TabsTrigger></TabsList><TabsContent value="bilibili" className="pt-4"><BiliSubscriptions compact inline /></TabsContent><TabsContent value="douyin" className="pt-4"><DouyinSubscriptions /></TabsContent><TabsContent value="youtube" className="pt-4"><YoutubeSubscriptions /></TabsContent></Tabs></TabsContent>
      <TabsContent value="categories" className="pt-5"><section className="overflow-hidden rounded-2xl border bg-card/70"><CategoryManager inline /></section></TabsContent>
      <TabsContent value="transfer" className="pt-5"><SubscriptionTransfer /></TabsContent>
      <TabsContent value="preferences" className="max-w-3xl space-y-5 pt-5">
      <section className="panel grid gap-5 p-5 sm:grid-cols-2">
        <label className="field">
          界面主题
          <select
            value={resolvedTheme === "dark" ? "dark" : "light"}
            onChange={(e) => setTheme(e.target.value)}
          >
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <label className="field">
          切换与动画
          <select
            value={motion.disabled ? "off" : "system"}
            onChange={(e) => motion.setDisabled(e.target.value === "off")}
          >
            <option value="system">跟随系统偏好</option>
            <option value="off">关闭动画</option>
          </select>
        </label>
      </section>
      <Status loading={pref.loading} error={pref.error} retry={pref.reload} />
      {pref.data && (
        <WidthEditor
          key={pref.data.readerWidth}
          value={pref.data.readerWidth}
          reload={pref.reload}
        />
      )}
      </TabsContent></Tabs>
    </div>
  );
}
function WidthEditor({ value, reload }: { value: number; reload: () => void }) {
  const [width, setWidth] = useState(value);
  return (
    <section className="panel space-y-4 p-5">
      <label className="field">
        文章正文宽度
        <input
          type="number"
          min={480}
          max={1100}
          value={width}
          onChange={(e) => setWidth(Number(e.target.value))}
        />
      </label>
      <Action
        run={() => api("/api/preferences", { readerWidth: width }, "PATCH")}
        onDone={reload}
      >
        保存阅读设置
      </Action>
    </section>
  );
}
