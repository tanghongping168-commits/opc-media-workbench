"use client";
import { useRef, type ReactNode, type PointerEvent } from "react";
import { useMotionPreference } from "@/components/providers";
import Link from "next/link";
import Image from "next/image";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** Cruip Open spotlight.tsx/workflows.tsx adaptation; see third-party/cruip-open/NOTICE.md. */
export function Spotlight({ children, className }: { children: ReactNode; className?: string }) {
  const container = useRef<HTMLDivElement>(null);
  const { reduced } = useMotionPreference();
  function move(event: PointerEvent<HTMLDivElement>) {
    if (reduced || event.pointerType !== "mouse" || document.documentElement.dataset.motion === "off") return;
    for (const card of container.current?.querySelectorAll<HTMLElement>(".cruip-card") ?? []) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mouse-x", `${event.clientX - rect.left}px`);
      card.style.setProperty("--mouse-y", `${event.clientY - rect.top}px`);
    }
  }
  return <div ref={container} onPointerMove={move} className={cn("cruip-spotlight", className)}>{children}</div>;
}
export function WorkflowCard({ href, title, description, image, step }: { href: string; title: string; description: string; image: string; step: string }) {
  return <Link href={href} className="cruip-card"><div className="cruip-card-inner">
    <ArrowUpRight aria-hidden="true" className="cruip-card-arrow absolute right-5 top-5 z-30 size-8 rounded-full border border-border bg-muted/65 p-1.5"/>
    <Image src={image} width={350} height={288} alt="" className="h-36 w-full object-cover object-center opacity-80"/>
    <div className="relative z-30 space-y-3 px-6 pb-6 pt-3"><span className="inline-flex rounded-full border border-input/50 bg-muted/40 px-2.5 py-0.5 text-xs text-primary">{step}</span><h3 className="text-lg font-semibold">{title}</h3><p className="text-sm leading-6 text-muted-foreground">{description}</p></div>
  </div></Link>;
}
