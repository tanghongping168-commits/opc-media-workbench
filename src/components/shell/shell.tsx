"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { motion } from "motion/react";
import { Search, Sun, Moon, LogOut } from "lucide-react";
import {
  Sidebar,
  SidebarProvider,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useMotionPreference } from "@/components/providers";
import { authClient } from "@/lib/auth-client";
import { GlobalSearch } from "./global-search";
import { primaryNavigation, isNavigationActive } from "./navigation";
function Navigation({ path }: { path: string }) {
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <nav aria-label="主要导航">
      <SidebarMenu className="gap-2">
        {primaryNavigation.map((item) => (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              asChild
              tooltip={item.label}
              isActive={isNavigationActive(path, item)}
              className="h-11 rounded-lg px-3 text-[13px]"
            >
              <Link
                href={item.href}
                aria-current={
                  isNavigationActive(path, item) ? "page" : undefined
                }
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                }}
              >
                <item.icon className="!size-[17px]" />
                <span>{item.label}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </nav>
  );
}
export function Shell({
  children,
  name,
  defaultOpen,
}: {
  children: React.ReactNode;
  name: string;
  defaultOpen: boolean;
}) {
  const path = usePathname(),
    router = useRouter(),
    { resolvedTheme, setTheme } = useTheme(),
    { reduced } = useMotionPreference();
  const [search, setSearch] = useState(false);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.isComposing && (e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setSearch((value) => !value);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  return (
    <SidebarProvider
      defaultOpen={defaultOpen}
      style={
        {
          "--sidebar-width": "184px",
          "--sidebar-width-icon": "56px",
        } as React.CSSProperties
      }
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:bg-card focus:p-3"
      >
        跳到主内容
      </a>
      <Sidebar collapsible="icon">
        <SidebarHeader className="px-5 py-7 group-data-[collapsible=icon]:px-3">
          <Link
            href="/feed"
            aria-label="OPC 阅读器"
            className="text-2xl font-semibold tracking-[-.06em] group-data-[collapsible=icon]:text-base"
          >
            OPC<span className="text-primary">.</span>
          </Link>
        </SidebarHeader>
        <SidebarContent className="px-2">
          <Navigation path={path} />
        </SidebarContent>
        <SidebarFooter className="border-t p-3">
          <div className="flex items-center gap-2">
            <span
              className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-xs text-primary"
              title={name}
            >
              {name.slice(0, 1)}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs group-data-[collapsible=icon]:hidden">
              {name}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="退出登录"
              className="group-data-[collapsible=icon]:hidden"
              onClick={async () => {
                await authClient.signOut();
                router.push("/login");
                router.refresh();
              }}
            >
              <LogOut size={15} />
            </Button>
          </div>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 bg-background">
        <header className="workbench-header flex shrink-0 items-center gap-3">
          <SidebarTrigger aria-label="切换导航栏" />
          <button
            className="mx-auto flex h-11 min-w-0 w-full max-w-md items-center gap-2 rounded-lg border bg-background/40 px-3 text-left text-xs text-muted-foreground md:h-9"
            aria-label="搜索工作台内容"
            onClick={() => setSearch(true)}
          >
            <Search size={15} />
            <span className="truncate">搜索工作台内容</span>
            <kbd className="ml-auto hidden rounded border px-1.5 text-[10px] sm:block">
              Ctrl K
            </kbd>
          </button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="切换浅深主题"
            onClick={() =>
              setTheme(resolvedTheme === "dark" ? "light" : "dark")
            }
          >
            <Sun className="hidden size-4 dark:block" />
            <Moon className="size-4 dark:hidden" />
          </Button>
        </header>
        <div
          id="main-content"
          className="workspace-main min-w-0 flex-1"
          tabIndex={-1}
        >
          <motion.div
            key={path}
            initial={reduced ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            className="mx-auto max-w-[1600px] p-4 pt-6 md:p-6 lg:p-7"
          >
            {children}
          </motion.div>
        </div>
      </SidebarInset>
      <Dialog open={search} onOpenChange={setSearch}>
        <DialogContent className="overflow-hidden p-0 sm:max-w-xl">
          <DialogHeader className="sr-only">
            <DialogTitle>搜索工作台内容</DialogTitle>
            <DialogDescription>搜索文章、视频、逐字稿和贴文。</DialogDescription>
          </DialogHeader>
          <GlobalSearch
            close={() => setSearch(false)}
            navigation={primaryNavigation}
          />
        </DialogContent>
      </Dialog>
    </SidebarProvider>
  );
}
