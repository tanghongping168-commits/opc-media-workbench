import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { z } from "zod";
import type { JobRun } from "@/generated/prisma/client";
import { transcriptSegment, transcriptSegments, transcriptText, type TranscriptSegment } from "@/contracts/transcript";
import { db } from "./db";
import { assertLease, finish, type JobPayload } from "./jobs";
import { DomainError } from "./errors";
import { readVideoSubtitles } from "./transcript-subtitles";
import { readBiliPlayback, parseDouyinPlayback } from "./playback-sources";
import { streamMedia } from "./media-stream";
import { bilibiliSession } from "./bilibili-session";
import { TRANSCRIPT_SCOPE, transcriptItem } from "./transcripts";
import { activeContentWhere } from "./retention";
import { lockOwner } from "./services/common";
import { localStateDirectory, projectRoot } from "./local-state";

const MAX_BYTES = 512 * 1024 * 1024;
function runProcess(command: string, args: string[], signal: AbortSignal, onLine?: (line: string) => void) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONUTF8: "1" } });
    let buffer = "", failed = false;
    const fail = (error: unknown) => { if (failed) return; failed = true; child.kill(); reject(error); };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 100000) return fail(new DomainError("TRANSCRIPT_INVALID", "识别输出超出安全大小，请重试。"));
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
        try { if (line) onLine?.(line); } catch (error) { fail(error); return; }
      }
    });
    child.stderr.resume(); // Never expose signed media URLs or local paths in errors.
    child.once("error", () => fail(new DomainError(signal.aborted ? "JOB_CANCELLED" : "ASR_RUNTIME_MISSING", signal.aborted ? "文案提取已停止。" : "本地识别组件未就绪，请运行 npm run transcript:setup。", 503)));
    child.once("close", code => {
      if (failed) return;
      if (signal.aborted) return fail(new DomainError("JOB_CANCELLED", "文案提取已停止。", 409));
      if (code !== 0) return fail(new DomainError("ASR_FAILED", "本地音频识别失败，请检查识别环境后重试。", 502));
      resolve();
    });
  });
}

export async function extractVideoTranscript(job: JobRun, parentSignal: AbortSignal) {
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(3 * 60 * 60 * 1000)]);
  const item = await transcriptItem(job.ownerId, (job.payload as JobPayload).itemId!);
  const phase = async (name: string, message: string) => {
    await db.$transaction(async tx => {
      await assertLease(tx, job.id, job.fencingToken);
      await tx.jobRun.update({ where: { id: job.id }, data: { phase: name, events: { create: { phase: name, message } } } });
    });
  };
  let result: { segments: TranscriptSegment[]; method: string; language: string } | null = null;
  if (item.platform === "bilibili") {
    await phase("subtitles", "正在检查视频字幕");
    try { result = await readVideoSubtitles(job.ownerId, item.externalId!, signal); } catch { signal.throwIfAborted(); }
  }
  if (!result) {
    const transcriptionDirectory = resolve(localStateDirectory(), "transcription");
    let config: { python: string; model: string; device: string; computeType: string; modelName: string };
    try {
      config = z.object({ python: z.string().min(1), model: z.string().min(1), device: z.enum(["cpu", "cuda"]), computeType: z.string().min(1), modelName: z.string().default("faster-whisper-small") }).parse(JSON.parse(await readFile(join(transcriptionDirectory, "config.json"), "utf8")));
      if (!existsSync(join(config.model, "model.bin"))) throw Error("Model missing");
    } catch { throw new DomainError("ASR_RUNTIME_MISSING", "本地识别模型未就绪，请运行 npm run transcript:setup 后重试。", 503); }
    await phase("waiting_asr", "等待本地识别资源");
    // A session advisory lock keeps CPU/GPU inference serial even across worker processes.
    const mutex = new Client({ connectionString: process.env.DATABASE_URL });
    await mutex.connect();
    const temporaryRoot = join(transcriptionDirectory, "tmp");
    let directory: string | undefined;
    try {
      while (!(await mutex.query("SELECT pg_try_advisory_lock(174019, 1) AS acquired")).rows[0].acquired) await delay(1000, undefined, { signal });
      signal.throwIfAborted();
      await phase("downloading_audio", "正在获取音频");
      const cookie = item.platform === "bilibili" ? (await bilibiliSession(job.ownerId)).cookie : "";
      const source = item.platform === "bilibili" ? await readBiliPlayback(item.externalId!, "16", signal, cookie) : parseDouyinPlayback(await (await import("./douyin-browser")).readDouyinVideo(job.ownerId, item.externalId!, signal), item.externalId!, "best");
      if (source.duration > 7200) throw new DomainError("TRANSCRIPT_TOO_LONG", "本地逐字稿目前支持 2 小时以内的视频。", 422);
      await mkdir(temporaryRoot, { recursive: true }); directory = await mkdtemp(join(temporaryRoot, "job-"));
      const media = join(directory, "source.mp4"), audio = join(directory, "audio.wav");
      const response = await streamMedia(source.dash?.audio[0]?.urls || source.urls, item.platform, null, signal);
      if (!response.ok || !response.body) throw new DomainError("AUDIO_UNAVAILABLE", "平台没有返回完整音频，请重试。", 502);
      if (Number(response.headers.get("content-length")) > MAX_BYTES) { await response.body.cancel(); throw new DomainError("AUDIO_TOO_LARGE", "音频来源超过 512MB，请选择较短的视频。", 422); }
      let bytes = 0, lastDownloadUpdate = 0;
      const totalBytes = Number(response.headers.get("content-length")), downloadUpdates: Promise<unknown>[] = [];
      const limiter = new Transform({ transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (Date.now() - lastDownloadUpdate > 10000) {
          lastDownloadUpdate = Date.now();
          const detail = totalBytes > 0 ? `${Math.min(99, Math.floor(bytes / totalBytes * 100))}%` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
          downloadUpdates.push(phase("downloading_audio", "正在获取音频 · " + detail).catch(() => {}));
        }
        callback(bytes > MAX_BYTES ? new DomainError("AUDIO_TOO_LARGE", "音频来源超过 512MB。", 422) : null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), limiter, createWriteStream(media, { flags: "wx" }), { signal });
      await Promise.all(downloadUpdates);
      await phase("preparing_audio", "正在准备语音识别");
      // The supported sources are MP4/M4A. Disable external media references before opening the file.
      const localFfmpeg = join(transcriptionDirectory, "tools", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
      const ffmpeg = process.env.OPC_FFMPEG || (existsSync(localFfmpeg) ? localFfmpeg : "ffmpeg");
      await runProcess(ffmpeg, ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0", "-i", media, "-vn", "-ac", "1", "-ar", "16000", "-threads", "2", "-t", "7200", audio], signal);
      await phase("transcribing", "正在识别口播，较长视频需要一些时间");
      const segments: TranscriptSegment[] = [];
      let language = "unknown", done = false, duration = source.duration, lastUpdate = 0, characters = 0;
      const updates: Promise<unknown>[] = [];
      await runProcess(config.python, [join(projectRoot(), "scripts/transcribe.py"), audio, "--model", config.model, "--device", config.device, "--compute-type", config.computeType], signal, line => {
        const raw = JSON.parse(line);
        if (raw.done === true) { done = true; return; }
        if (typeof raw.language === "string") {
          language = raw.language; duration = Number(raw.duration) || duration;
          if (duration + Math.max(3, source.duration * .02) < source.duration) throw new DomainError("AUDIO_INCOMPLETE", "平台返回的音频短于视频，可能只有预览片段。请连接平台账号后重试。", 422);
          return;
        }
        const segment = transcriptSegment.parse(raw);
        segments.push(segment);
        characters += segment.text.length;
        if (segments.length > 50000 || characters > 2_000_000) throw new DomainError("TRANSCRIPT_TOO_LARGE", "文字稿超出大小限制。", 422);
        if (Date.now() - lastUpdate > 15000) {
          lastUpdate = Date.now();
          updates.push(phase("transcribing", `正在识别口播 · ${Math.min(99, Math.floor(segment.end / duration * 100))}%`).catch(() => {}));
        }
      });
      await Promise.all(updates);
      if (!done) throw new DomainError("ASR_INCOMPLETE", "音频识别未完成，请重试。", 502);
      if (!segments.length) throw new DomainError("NO_SPEECH", "没有识别到清晰的人声，这段视频可能是音乐或无声内容。", 422);
      result = { segments: transcriptSegments.parse(segments), language, method: config.modelName };
    } finally {
      try { await mutex.end(); }
      finally { if (directory && directory.startsWith(temporaryRoot + (process.platform === "win32" ? "\\" : "/"))) await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
    }
  }
  signal.throwIfAborted();
  const text = transcriptText(result.segments);
  await db.$transaction(async tx => {
    await lockOwner(tx, job.ownerId, "collection");
    await assertLease(tx, job.id, job.fencingToken);
    if (!await tx.contentItem.findFirst({ where: { id: item.id, ownerId: job.ownerId, ...activeContentWhere() } })) throw new DomainError("NOT_FOUND", "视频已移除，提取结果不再保存。", 404);
    const hash = createHash("sha256").update(JSON.stringify(result)).digest("hex");
    const version = await tx.contentVersion.upsert({
      where: { itemId_textHash_normalizerVersion_scope: { itemId: item.id, textHash: hash, normalizerVersion: "opc-transcript-v1", scope: TRANSCRIPT_SCOPE } },
      create: { ownerId: job.ownerId, itemId: item.id, textHash: hash, normalizerVersion: "opc-transcript-v1", scope: TRANSCRIPT_SCOPE, text, blocks: result.segments, provenance: { method: result.method, language: result.language, sourceUrl: item.originalUrl } }, update: {},
    });
    await finish(tx, job.id, job.fencingToken, { versionId: version.id });
  });
}
