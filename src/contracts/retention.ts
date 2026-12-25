import { z } from "zod";
export const historyDaysInput = z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(180), z.literal(365)]);
export const timeRangeInput = z.enum(["7", "30", "90", "180", "365", "all"]);
export const timeRanges = [
  { value: "7", label: "近 7 天" },
  { value: "30", label: "近 30 天" },
  { value: "90", label: "近 3 个月" },
  { value: "180", label: "近半年" },
  { value: "365", label: "近 1 年" },
] as const;
export const RETENTION_DAYS = 365;
export function daysAgo(days: number, now = new Date()) {
  return new Date(now.getTime() - days * 86_400_000);
}
