import { describe, expect, it, vi } from "vitest";
import { resilientMediaResponse } from "@/server/media-response";

function interrupted(start = 0, end = 9, total = 10) {
  let sent = false;
  const body = new ReadableStream<Uint8Array>({ pull(controller) {
    if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode("012")); }
    else controller.error(new Error("ECONNRESET"));
  } });
  return new Response(body, { status: 206, headers: { "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${total}`, "content-type": "video/mp4" } });
}
describe("interrupted video transport", () => {
  it("delivers the first fragment before the remaining bytes exist", async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const original = new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; controller.enqueue(new TextEncoder().encode("012")); } }), { status: 206, headers: { "content-length": "10", "content-range": "bytes 0-9/10" } });
    const reader = resilientMediaResponse(original, vi.fn(), new AbortController().signal).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("012");
    source.enqueue(new TextEncoder().encode("3456789")); source.close();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("3456789");
    expect((await reader.read()).done).toBe(true);
  });
  it("resumes a silent body without refreshing playback metadata or duplicating bytes", async () => {
    vi.useFakeTimers();
    try {
      const original = new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode("012")); } }), { status: 206, headers: { "content-length": "10", "content-range": "bytes 0-9/10" } });
      const reopen = vi.fn(async () => new Response("3456789", { status: 206, headers: { "content-range": "bytes 3-9/10", "content-length": "7" } }));
      const result = resilientMediaResponse(original, reopen, new AbortController().signal).text();
      await vi.advanceTimersByTimeAsync(8001);
      expect(await result).toBe("0123456789"); expect(reopen).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it("resumes only missing bytes without changing the response seen by the player", async () => {
    const reopen = vi.fn(async () => new Response("3456789", { status: 206, headers: { "content-range": "bytes 3-9/10", "content-length": "7" } }));
    const response = resilientMediaResponse(interrupted(), reopen, new AbortController().signal);
    expect(await response.text()).toBe("0123456789");
    expect(reopen).toHaveBeenCalledWith("bytes=3-9", 0, expect.any(AbortSignal));
    expect(response.headers.get("content-range")).toBe("bytes 0-9/10");
    expect(response.headers.get("content-length")).toBe("10");
  });
  it("resumes at the absolute byte offset after seeking", async () => {
    const reopen = vi.fn(async () => new Response("3456789", { status: 206, headers: { "content-range": "bytes 103-109/1000" } }));
    expect(await resilientMediaResponse(interrupted(100, 109, 1000), reopen, new AbortController().signal).text()).toBe("0123456789");
    expect(reopen).toHaveBeenCalledWith("bytes=103-109", 0, expect.any(AbortSignal));
  });
  it("refuses a CDN that ignores the resumed byte range", async () => {
    const reopen = vi.fn(async () => new Response("0123456789", { status: 200 }));
    await expect(resilientMediaResponse(interrupted(), reopen, new AbortController().signal).text()).rejects.toThrow("inconsistent resume range");
  });
  it("bounds retries when a CDN repeatedly disconnects", async () => {
    const reopen = vi.fn(async (range: string) => {
      const start = Number(range.match(/\d+/)![0]);
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("Disconnected")); } }), { status: 206, headers: { "content-range": `bytes ${start}-9/10` } });
    });
    await expect(resilientMediaResponse(interrupted(), reopen, new AbortController().signal).text()).rejects.toThrow("Disconnected");
    expect(reopen).toHaveBeenCalledTimes(3);
  });
  it("does not retry after the browser cancels its request", async () => {
    const abort = new AbortController(), reopen = vi.fn();
    const response = resilientMediaResponse(interrupted(), reopen, abort.signal);
    abort.abort();
    await expect(response.text()).rejects.toBeDefined();
    expect(reopen).not.toHaveBeenCalled();
  });
});
