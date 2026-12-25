import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { activeContentWhere, timeRangeWhere } from "@/server/retention";
import { timeRangeInput } from "@/contracts/retention";
export const GET = endpoint(async (request, ownerId) => {
  const params = new URL(request.url).searchParams,
    page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(params.get("page") || 1),
    size = 30;
  const state = z
    .enum(["all", "saved", "later", "watched", "unread"])
    .parse(params.get("state") || "all");
  const search = params.get("q")?.trim().slice(0, 120),
    sourceId = params.get("sourceId"),
    folder = params.get("folder");
  const range = timeRangeInput.parse(params.get("days") || "365");
  const where: Prisma.ContentItemWhereInput = {
    ownerId,
    type: "article",
    deletedAt: null,
    AND: [
      activeContentWhere(), timeRangeWhere(range, state),
      { OR: [{ state: { is: null } }, { state: { is: { archived: false } } }] },
      ...(sourceId
        ? [{ sources: { some: { sourceId, source: { ownerId } } } }]
        : []),
      ...(folder
        ? [{ sources: { some: { source: { ownerId, folder } } } }]
        : []),
      ...(state === "saved" ? [{ state: { is: { saved: true } } }] : []),
      ...(state === "later" ? [{ state: { is: { later: true } } }] : []),
      ...(state === "watched"
        ? [{ state: { is: { readState: { in: ["read", "studied"] } } } }]
        : []),
      ...(state === "unread"
        ? [
            {
              OR: [
                { state: { is: null } },
                { state: { is: { readState: "unread" } } },
              ],
            },
          ]
        : []),
      ...(search
        ? [
            {
              OR: [
                { title: { contains: search, mode: "insensitive" as const } },
                {
                  description: {
                    contains: search,
                    mode: "insensitive" as const,
                  },
                },
              ],
            },
          ]
        : []),
    ],
  };
  const [items, total] = await db.$transaction([
    db.contentItem.findMany({
      where,
      include: {
        state: true,
        sources: { include: { source: { select: { name: true, id: true } } } },
      },
      orderBy: [
        { publishedAt: { sort: "desc", nulls: "last" } },
        { id: "desc" },
      ],
      skip: (page - 1) * size,
      take: size,
    }),
    db.contentItem.count({ where }),
  ]);
  return { items, total, pages: Math.ceil(total / size) };
});
