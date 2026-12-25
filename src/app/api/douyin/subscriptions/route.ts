import { endpoint } from "@/server/api";
import { douyinInput, douyinCursor } from "@/contracts/douyin";
import { parseDouyinLink } from "@/server/adapters/douyin";
import { db } from "@/server/db";
import { enqueueInTransaction } from "@/server/jobs";
import { lockOwner } from "@/server/services/common";
import { DomainError } from "@/server/errors";
import { ensureVideoCategory } from "@/server/video-categories";
export const POST = endpoint(async (request, ownerId) => {
  const input = douyinInput.parse(await request.json()), link = parseDouyinLink(input.url);
  if (link.kind !== "user") throw new DomainError("DOUYIN_SELECT_CREATOR", "请先解析链接并选择要订阅的博主。");
  return db.$transaction(async tx => {
    await lockOwner(tx, ownerId, "collection");
    const source = await tx.source.upsert({
      where: { ownerId_url: { ownerId, url: link.url } },
      create: { ownerId, url: link.url, type: "douyin", name: input.name || "抖音博主 " + link.secUid.slice(-8), folder: input.folder, intervalMin: input.intervalMin, historyDays: input.historyDays, nextCheckAt: new Date(Date.now() + input.intervalMin * 60000), capabilities: { supportsAuthorUpdates: true, supportsHistory: true, supportsEmbed: true, supportsTranscript: false }, cursor: douyinCursor.parse({ secUid: link.secUid }) },
      update: {},
    });
    await ensureVideoCategory(tx, ownerId, source.folder);
    const job = source.status === "active" ? await enqueueInTransaction(tx, ownerId, "source.sync", { sourceId: source.id }) : null;
    return { source, jobRunId: job?.id ?? null, paused: source.status !== "active" };
  });
});
