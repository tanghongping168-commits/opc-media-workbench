// Resume interrupted CDN responses at the last byte delivered to the browser.
// Keeping the original response headers lets the browser decode and seek normally.
export function resilientMediaResponse(response: Response, reopen: (range: string, attempt: number, signal: AbortSignal) => Promise<Response>, signal: AbortSignal, idleMs = 8000) {
  const match = response.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  const length = Number(response.headers.get("content-length"));
  if (!response.body || ![200, 206].includes(response.status) || !Number.isSafeInteger(length) || length <= 0 || (response.status === 206 && !match)) return response;
  const start = match ? Number(match[1]) : 0, end = start + length - 1, total = match ? Number(match[3]) : length;
  if (match && (Number(match[2]) !== end || end >= total)) throw new Error("Invalid media response range");
  const controller = new AbortController(), combined = AbortSignal.any([signal, controller.signal]);
  let reader = response.body.getReader(), received = 0, attempts = 0;
  async function nextChunk() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The timer runs only while the browser is pulling, never while a paused
      // client applies backpressure. A silent CDN is resumed at the byte offset.
      return await Promise.race([reader.read(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Media source stopped sending bytes")), idleMs); })]);
    } finally { clearTimeout(timer); }
  }
  const body = new ReadableStream<Uint8Array>({
    async pull(output) {
      while (!combined.aborted) {
        try {
          const chunk = await nextChunk();
          if (chunk.done) {
            if (received !== length) throw new Error("Incomplete media response");
            output.close(); return;
          }
          if (received + chunk.value.byteLength > length) throw new Error("Media response exceeds requested range");
          received += chunk.value.byteLength;
          output.enqueue(chunk.value);
          if (received === length) { output.close(); await reader.cancel().catch(() => {}); }
          return;
        } catch (error) {
          await reader.cancel().catch(() => {});
          if (combined.aborted || attempts >= 3 || received >= length) { output.error(error); return; }
          let resumed: Response;
          try {
            resumed = await reopen("bytes=" + (start + received) + "-" + end, attempts++, combined);
            const actual = resumed.headers.get("content-range");
            if (resumed.status !== 206 || actual !== "bytes " + (start + received) + "-" + end + "/" + total || !resumed.body) {
              await resumed.body?.cancel();
              throw new Error("Video source returned an inconsistent resume range");
            }
            reader = resumed.body.getReader();
          } catch (resumeError) { output.error(resumeError); return; }
        }
      }
      output.error(combined.reason);
    },
    async cancel(reason) { controller.abort(reason); await reader.cancel(reason).catch(() => {}); },
  });
  return new Response(body, { status: response.status, headers: response.headers });
}
