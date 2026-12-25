import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { activeContentWhere, timeRangeWhere } from "@/server/retention";
import { timeRangeInput } from "@/contracts/retention";

export const GET = endpoint(async (request, ownerId) => {
  const q = new URL(request.url).searchParams;
  const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(q.get("page") || 1),
    pageSize = 36;
  const state = z
    .enum(["all", "saved", "later", "watched", "unread"])
    .parse(q.get("state") || "all");
  const sort = z.enum(["latest", "oldest"]).parse(q.get("sort") || "latest");
  const range = timeRangeInput.parse(q.get("days") || "365");
  const platform = z.enum(["all", "bilibili", "douyin", "youtube"]).parse(q.get("platform") || "all");
  const base: Prisma.ContentItemWhereInput = {
    ownerId,
    deletedAt: null,
    type: "video",
    platform: platform === "all" ? { in: ["bilibili", "douyin", "youtube"] } : platform,
    OR: [{ state: { is: { archived: false } } }, { state: { is: null } }],
    AND: [activeContentWhere(), { OR: [{ libraryAt: null }, { sources: { some: { source: { ownerId } } } }] }],
  };
  const sourceId = q.get("sourceId"),
    folder = q.get("folder"),
    search = q.get("q")?.trim().slice(0, 120);
  const where: Prisma.ContentItemWhereInput = {
    ...base,
    AND: [
      ...(base.AND as Prisma.ContentItemWhereInput[]), timeRangeWhere(range, state),
      ...(sourceId
        ? [{ sources: { some: { sourceId, source: { ownerId } } } }]
        : []),
      ...(folder
        ? [{ sources: { some: { source: { ownerId, folder } } } }]
        : []),
      ...(state === "saved" ? [{ state: { is: { saved: true } } }] : []),
      ...(state === "later" ? [{ state: { is: { later: true } } }] : []),
      ...(state === "watched"
        ? [{ state: { is: { readState: "read" } } }]
        : []),
      ...(state === "unread"
        ? [
            {
              OR: [
                { state: { is: { readState: "unread" } } },
                { state: { is: null } },
              ],
            },
          ]
        : []),
      ...(search
        ? [
            {
              OR: [
                { title: { contains: search, mode: "insensitive" as const } },
                { author: { contains: search, mode: "insensitive" as const } },
                {
                  sources: {
                    some: {
                      source: {
                        ownerId,
                        name: {
                          contains: search,
                          mode: "insensitive" as const,
                        },
                      },
                    },
                  },
                },
              ],
            },
          ]
        : []),
    ],
  };
  const [items, total, all, saved, later, watched] = await db.$transaction([
    db.contentItem.findMany({
      where,
      include: {
        state: true,
        sources: {
          include: {
            source: { select: { id: true, name: true, folder: true } },
          },
        },
      },
      orderBy: [
        {
          publishedAt: {
            sort: sort === "latest" ? "desc" : "asc",
            nulls: "last",
          },
        },
        { id: "desc" },
      ],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.contentItem.count({ where }),
    db.contentItem.count({ where: base }),
    db.contentItem.count({
      where: { ...base, state: { is: { saved: true, archived: false } } },
    }),
    db.contentItem.count({
      where: { ...base, state: { is: { later: true, archived: false } } },
    }),
    db.contentItem.count({
      where: { ...base, state: { is: { readState: "read", archived: false } } },
    }),
  ]);
  return {
    items,
    total,
    page,
    pageSize,
    pages: Math.ceil(total / pageSize),
    counts: { all, saved, later, watched },
  };
});
