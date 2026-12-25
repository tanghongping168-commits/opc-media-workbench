import { endpoint } from "@/server/api";
import { db } from "@/server/db";
import { z } from "zod";
import { DomainError } from "@/server/errors";
import { lockOwner } from "@/server/services/common";
import { historyDaysInput } from "@/contracts/retention";
import { biliCursor } from "@/contracts/bilibili";
import { readYoutubeCursor, youtubeSectionsInput } from "@/contracts/youtube";
import { enqueueInTransaction } from "@/server/jobs";
import { douyinCursor } from "@/contracts/douyin";
import { ensureVideoCategory } from "@/server/video-categories";
import { categoryName } from "@/contracts/video-categories";
import { removalPreview, unsubscribe } from "@/server/unsubscribe";
const idFrom = (r: Request) => new URL(r.url).pathname.split("/").pop()!;
export const GET = endpoint(async (request, ownerId) => removalPreview(ownerId, idFrom(request)));
export const PATCH = endpoint(async (request, ownerId) => {
  const { expectedFolder, youtubeSections, ...patch } = z.object({name:z.string().trim().min(1).max(120).optional(),status:z.enum(["active","paused"]).optional(),intervalMin:z.number().int().min(15).max(10080).optional(),folder:categoryName.optional(),expectedFolder:categoryName.optional(),historyDays:historyDaysInput.optional(),youtubeSections:youtubeSectionsInput.optional()}).parse(await request.json());
  return db.$transaction(async tx => {
    await lockOwner(tx,ownerId,"collection");
    const source = await tx.source.findFirst({where:{id:idFrom(request),ownerId}});
    if(!source) throw new DomainError("NOT_FOUND","来源不存在。",404);
    if (youtubeSections && source.type !== "youtube") throw new DomainError("PLATFORM_UNSUPPORTED", "栏目选择仅适用于 YouTube 订阅。");
    if (expectedFolder !== undefined && source.folder !== expectedFolder) throw new DomainError("CATEGORY_CHANGED", "此博主的类型已在其他页面修改，请刷新后重试。", 409);
    if (patch.folder && ["bilibili", "douyin", "youtube", "x", "weibo"].includes(source.type)) await ensureVideoCategory(tx, ownerId, patch.folder);
    const changedRange = patch.historyDays !== undefined && patch.historyDays !== source.historyDays;
    const cursor = source.type === "bilibili" && changedRange ? biliCursor.parse(source.cursor) : null;
    const ytCurrent = source.type === "youtube" ? readYoutubeCursor(source.cursor) : null;
    const changedSections = !!youtubeSections && !!ytCurrent && (JSON.stringify(youtubeSections) !== JSON.stringify(ytCurrent.sections) || (source.cursor as { adapterVersion?: number })?.adapterVersion !== 2);
    const ytCursor = ytCurrent && (changedRange || changedSections) ? ytCurrent : null;
    const dyCursor = source.type === "douyin" && changedRange ? douyinCursor.parse(source.cursor) : null;
    await tx.source.update({where:{id:source.id},data:{...patch,
      ...(changedRange || changedSections || patch.status === "active" ? {nextCheckAt:new Date()}:{}),
      ...(cursor ? {cursor:{...cursor,afterAid:null,recentAids:[],historyComplete:false,generation:cursor.generation+1}}:{}),
      ...(ytCursor ? {cursor:{...ytCursor,sections:youtubeSections || ytCursor.sections,sectionIndex:0,completedSections:[],nextToken:null,recentTokens:[],pages:0,historyComplete:false,generation:ytCursor.generation+1},health:"pending",lastError:null}:{}),
      ...(dyCursor ? {cursor:{...dyCursor,nextCursor:"0",recentCursors:[],historyComplete:false,generation:dyCursor.generation+1}}:{}),
    }});
    if (ytCursor && (patch.status || source.status) === "active") await enqueueInTransaction(tx, ownerId, "source.sync", { sourceId: source.id });
    return {ok:true};
  });
});
export const DELETE = endpoint(async (request, ownerId) => {
  const body = z.object({ confirmed: z.boolean().optional(), keepSaved: z.boolean().optional() }).parse(await request.json().catch(() => ({})));
  return unsubscribe(ownerId, idFrom(request), body.confirmed === true, body.keepSaved === true);
});
