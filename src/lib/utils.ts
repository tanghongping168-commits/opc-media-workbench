import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
export function formatDate(value: Date | string | null, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) { return value ? new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", ...options }).format(new Date(value)) : "日期未知"; }

