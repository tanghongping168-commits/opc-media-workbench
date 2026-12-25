"use client";
import { Button } from "@/components/ui/button";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) { return <div className="panel m-6 p-8"><h1 className="section-heading">暂时无法打开此页面</h1><p className="my-3 text-sm text-muted-foreground">请确认数据库服务正在运行。已有资料不会因为此次错误被删除。</p><Button onClick={reset}>重新尝试</Button></div>; }

