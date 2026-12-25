import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createAuth } from "@/server/auth";
import { GET, POST } from "@/app/api/videos/[id]/transcript/route";
import { POST as cancel } from "@/app/api/jobs/[id]/cancel/route";
import { readVideoSubtitles } from "@/server/transcript-subtitles";
import { extractVideoTranscript } from "@/server/transcription-worker";
import { TRANSCRIPT_SCOPE } from "@/server/transcripts";
import { unsubscribe } from "@/server/unsubscribe";
vi.mock("@/server/transcript-subtitles", () => ({ readVideoSubtitles: vi.fn() }));
let owner: string, cookie: string, otherCookie: string, itemId: string;
beforeAll(async () => {
  if (!process.env.OPC_TEST_DATABASE) throw Error("Isolated database required");
  for (const other of [false, true]) {
    const result = await createAuth(true).api.signUpEmail({ body: { email: (other ? "transcript-other" : "transcript-owner") + "@example.test", password: "isolated-transcript-password-123", name: "Transcript" }, asResponse: true });
    const token = result.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    if (other) otherCookie = token; else { owner = (await result.json()).user.id; cookie = token; }
  }
});
beforeEach(async () => {
  vi.mocked(readVideoSubtitles).mockReset();
  const item = await db.contentItem.create({ data: { ownerId: owner, platform: "bilibili", externalId: "BV1" + crypto.randomUUID().replaceAll("-", "").slice(0, 9), type: "video", canonicalUrl: "https://transcript.test/" + crypto.randomUUID(), originalUrl: "https://www.bilibili.com/video/BV1Nyp96pEGD", title: "逐字稿测试", tags: [] } }); itemId = item.id;
});
afterAll(async () => db.$disconnect());
function request(path: string, method = "GET", token = cookie) { return new Request("http://127.0.0.1:3000/api/" + path, { method, headers: { cookie: token, origin: "http://127.0.0.1:3000" } }); }
const route = () => "videos/" + itemId + "/transcript";
async function running() {
  const receipt = await (await POST(request(route(), "POST"))).json();
  return db.jobRun.update({ where: { id: receipt.jobId }, data: { status: "running", fencingToken: 1, attempts: 1, leaseExpiresAt: new Date(Date.now() + 90000) } });
}
describe("video transcript lifecycle", () => {
  it("isolates access, rejects removed videos and does not start work on GET", async () => {
    expect((await GET(request(route(), "GET", otherCookie))).status).toBe(404);
    expect((await POST(request(route(), "POST", otherCookie))).status).toBe(404);
    expect((await (await GET(request(route()))).json()).job).toBeNull();
    await db.contentItem.update({ where: { id: itemId }, data: { deletedAt: new Date() } });
    expect((await POST(request(route(), "POST"))).status).toBe(404);
  });
  it("deduplicates concurrent clicks and stores only one active transcription", async () => {
    const receipts = await Promise.all(Array.from({ length: 5 }, async () => (await POST(request(route(), "POST"))).json()));
    expect(new Set(receipts.map(receipt => receipt.jobId)).size).toBe(1);
    const job = await db.jobRun.findUniqueOrThrow({ where: { id: receipts[0].jobId } });
    expect(job).toMatchObject({ type: "video.transcribe", status: "queued", maxAttempts: 1 });
  });
  it("saves timed original subtitles and reuses the stored result without another job", async () => {
    vi.mocked(readVideoSubtitles).mockResolvedValue({ segments: [{ start: 1, end: 3, text: "这个说法还需要验证。" }], language: "zh-CN", method: "platform-subtitle" });
    const job = await running(); await extractVideoTranscript(job, new AbortController().signal);
    const view = await (await GET(request(route()))).json();
    expect(view.transcript).toMatchObject({ text: "这个说法还需要验证。", method: "platform-subtitle", segments: [{ start: 1, end: 3 }] });
    expect(view.job.status).toBe("succeeded");
    expect(await (await POST(request(route(), "POST"))).json()).toEqual({ cached: true });
    expect(await db.contentVersion.count({ where: { itemId, scope: TRANSCRIPT_SCOPE } })).toBe(1);
  });
  it("never commits results after cancellation or video removal", async () => {
    const job = await running();
    vi.mocked(readVideoSubtitles).mockImplementation(async () => { await cancel(request("jobs/" + job.id + "/cancel", "POST")); return { segments: [{ start: 0, end: 1, text: "取消后的结果" }], method: "platform-subtitle", language: "zh-CN" }; });
    await expect(extractVideoTranscript(job, new AbortController().signal)).rejects.toMatchObject({ code: "JOB_CANCELLED" });
    expect(await db.contentVersion.count({ where: { itemId, scope: TRANSCRIPT_SCOPE } })).toBe(0);
    const other = await db.jobRun.update({ where: { id: job.id }, data: { cancelRequestedAt: null } });
    vi.mocked(readVideoSubtitles).mockImplementation(async () => { await db.contentItem.update({ where: { id: itemId }, data: { deletedAt: new Date() } }); return { segments: [{ start: 0, end: 1, text: "删除后的结果" }], method: "platform-subtitle", language: "zh-CN" }; });
    await expect(extractVideoTranscript(other, new AbortController().signal)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("stops transcription when unsubscribing removes its video", async () => {
    const source = await db.source.create({ data: { ownerId: owner, type: "bilibili", name: "转录取消", url: "https://transcript.test/source/" + crypto.randomUUID(), capabilities: {}, items: { create: { itemId } } } });
    const job = await running();
    expect(await unsubscribe(owner, source.id, true)).toEqual({ ok: true, removedVideos: 1 });
    expect(await db.jobRun.findUnique({ where: { id: job.id } })).toMatchObject({ status: "cancelled", phase: "unsubscribed", fencingToken: 2 });
    expect((await GET(request(route()))).status).toBe(404);
  });
});
