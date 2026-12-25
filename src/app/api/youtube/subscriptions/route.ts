import { endpoint } from "@/server/api";
import { youtubeInput, youtubeCursor } from "@/contracts/youtube";
import { resolveYoutubeChannel } from "@/server/adapters/youtube";
import { db } from "@/server/db";
import { enqueueInTransaction } from "@/server/jobs";
import { lockOwner } from "@/server/services/common";
import { ensureVideoCategory } from "@/server/video-categories";

export const POST = endpoint(async (request, ownerId) => {
  const input = youtubeInput.parse(await request.json());
  const channel = await resolveYoutubeChannel(input.url, request.signal);
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const source = await tx.source.upsert({
      where: { ownerId_url: { ownerId, url: channel.url } },
      create: { ownerId, type: "youtube", url: channel.url, name: input.name || channel.name, folder: input.folder, intervalMin: input.intervalMin, historyDays: input.historyDays, nextCheckAt: new Date(Date.now() + input.intervalMin * 60000), capabilities: { supportsAuthorUpdates: true, supportsHistory: true, supportsEmbed: true, supportsTranscript: false }, cursor: youtubeCursor.parse({ channelId: channel.channelId, avatarUrl: channel.avatarUrl, sections: input.youtubeSections }) },
      update: {},
    });
    await ensureVideoCategory(tx, ownerId, source.folder);
    const job = source.status === "active" ? await enqueueInTransaction(tx, ownerId, "source.sync", { sourceId: source.id }) : null;
    return { source, jobRunId: job?.id ?? null, paused: source.status !== "active" };
  });
});
