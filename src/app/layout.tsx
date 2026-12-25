import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/providers";
export const metadata: Metadata = { title: { default: "OPC · 订阅阅读器", template: "%s · OPC" }, description: "集中阅读关注博主的文章与视频。" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="zh-CN" suppressHydrationWarning><body><Providers>{children}</Providers></body></html>; }


