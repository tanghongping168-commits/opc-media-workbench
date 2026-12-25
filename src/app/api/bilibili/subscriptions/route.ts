import { endpoint } from "@/server/api";
import { bilibiliInput, biliCursor } from "@/contracts/bilibili";
import {
  parseBilibiliUid,
  readBilibiliProfile,
} from "@/server/adapters/bilibili";
import { db } from "@/server/db";
import { enqueueInTransaction } from "@/server/jobs";
import { lockOwner } from "@/server/services/common";
import { DomainError } from "@/server/errors";
import { ensureVideoCategory } from "@/server/video-categories";

export const POST = endpoint(async (request, ownerId) => {
  const input = bilibiliInput.parse(await request.json());
  const uid = parseBilibiliUid(input.url),
    url = "https://space.bilibili.com/" + uid;
  // Save a valid subscription even when the profile endpoint is temporarily unavailable.
  const profile = await readBilibiliProfile(
    uid,
    AbortSignal.timeout(12000),
  ).catch((error) => {
    if (error instanceof DomainError && error.code === "BILIBILI_NOT_FOUND")
      throw error;
    return null;
  });
  return db.$transaction(async (tx) => {
    await lockOwner(tx, ownerId, "collection");
    const source = await tx.source.upsert({
      where: { ownerId_url: { ownerId, url } },
      create: {
        ownerId,
        url,
        type: "bilibili",
        name: input.name || profile?.name || "B站 UP " + uid,
        folder: input.folder,
        intervalMin: input.intervalMin,
        historyDays: input.historyDays,
        nextCheckAt: new Date(Date.now() + input.intervalMin * 60000),
        capabilities: {
          supportsAuthorUpdates: true,
          supportsHistory: true,
          supportsEmbed: true,
          supportsTranscript: false,
        },
        cursor: biliCursor.parse({
          uid,
          avatarUrl: profile?.avatarUrl,
          total: profile?.total,
        }),
      },
      update: {},
    });
    await ensureVideoCategory(tx, ownerId, source.folder);
    const job =
      source.status === "active"
        ? await enqueueInTransaction(tx, ownerId, "source.sync", {
            sourceId: source.id,
          })
        : null;
    return {
      source,
      jobRunId: job?.id ?? null,
      paused: source.status !== "active",
    };
  });
});
