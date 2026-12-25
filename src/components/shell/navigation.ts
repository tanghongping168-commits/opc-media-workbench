import { Archive, Inbox, Rss, Settings } from "lucide-react";
export const primaryNavigation = [
  { href: "/feed", label: "阅读器", icon: Rss },
  { href: "/inbox", label: "待看", icon: Inbox },
  { href: "/library", label: "资料库", icon: Archive },
  { href: "/settings", label: "设置", icon: Settings },
];
export const allNavigation = primaryNavigation;
export function isNavigationActive(path: string, item: { href: string }) {
  return (
    path === item.href || (item.href === "/feed" && path.startsWith("/items/"))
  );
}
