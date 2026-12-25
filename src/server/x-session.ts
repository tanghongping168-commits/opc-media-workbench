import { readFile, access } from "node:fs/promises";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { type XSelections } from "@/contracts/x";
import { DomainError } from "./errors";
import { parseXTimeline } from "./adapters/x-timeline";
import { localStateDirectory, projectRoot } from "./local-state";

export async function xConnected(ownerId: string) {
  try {
    const binding = JSON.parse(await readFile(/* turbopackIgnore: true */ resolve(localStateDirectory(), "x-connection.json"), "utf8"));
    if (binding.ownerId !== ownerId) return false;
    await access(/* turbopackIgnore: true */ resolve(localStateDirectory(), "x-cookies.json"));
    return true;
  } catch { return false; }
}
export async function readXTimeline(ownerId: string, handle: string, settings: XSelections, cursor: string | null, parentSignal?: AbortSignal) {
  if (!await xConnected(ownerId)) return null;
  const signal = AbortSignal.any([...(parentSignal ? [parentSignal] : []), AbortSignal.timeout(100_000)]);
  const python = resolve(localStateDirectory(), "x-runtime", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const script = resolve(projectRoot(), "scripts/x-timeline-fetch.py"), file = resolve(localStateDirectory(), "x-cookies.json");
  const args = [script, "--file", file, "--handle", handle, "--days", String(settings.days), ...(cursor ? ["--cursor", cursor] : []), ...(settings.postKinds.includes("reply") ? ["--replies"] : [])];
  const raw = await new Promise<unknown>((fulfill, reject) => {
    const child = spawn(python, args, { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONUTF8: "1" } });
    let output = "", done = false;
    const fail = (error: DomainError) => { if (done) return; done = true; child.kill(); reject(error); };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output += chunk; if (output.length > 16_000_000) fail(new DomainError("X_TIMELINE_INVALID", "X 返回内容过大，进度未更新。", 502)); });
    child.stderr.resume();
    child.once("error", () => fail(new DomainError("X_RUNTIME_UNAVAILABLE", "X 本机读取组件未就绪或请求已停止，已获取的内容会保留。", 503)));
    child.once("close", () => {
      if (done) return;
      done = true;
      if (signal.aborted) return reject(new DomainError("X_REQUEST_ABORTED", "X 读取已停止，进度未更新。", 409));
      try { fulfill(JSON.parse(output)); } catch { reject(new DomainError("X_TIMELINE_INVALID", "X 本机读取结果无法识别，进度未更新。", 502)); }
    });
  });
  if (!(raw && typeof raw === "object" && "ok" in raw && raw.ok)) {
    const reason = raw && typeof raw === "object" && "reason" in raw ? raw.reason : "";
    const message = reason === "session_rejected" ? "X 登录状态已失效，请更新本机 Cookie。" : reason === "rate_limited" ? "X 返回限流，请稍后再试；已获取帖子和历史进度会保留。" : reason === "manual_verification_required" ? "X 要求在原站完成验证，已停止获取。" : "X 登录态读取暂未成功，可能是接口变化或网络问题；已获取的内容会保留。";
    throw new DomainError("X_TIMELINE_UNAVAILABLE", message, 502);
  }
  return parseXTimeline(raw, handle);
}
