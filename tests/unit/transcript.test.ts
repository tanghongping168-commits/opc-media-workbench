import { describe, expect, it, vi } from "vitest";
import { transcriptSegments, transcriptSrt, transcriptText } from "@/contracts/transcript";
import { safeFetch } from "@/server/extraction/safe-fetch";
import { readVideoSubtitles } from "@/server/transcript-subtitles";
import { rankBiliSubtitles } from "@/server/vendor/bilinote-subtitles";
vi.mock("@/server/extraction/safe-fetch", () => ({ safeFetch: vi.fn() }));
vi.mock("@/server/bilibili-session", () => ({ bilibiliSession: vi.fn(async () => ({ cookie: "SESSDATA=private", version: "test" })) }));
vi.mock("@/server/bilibili-wbi", () => ({ publicWbiQuery: vi.fn(async () => "signed-query") }));
function fetched(value: unknown, finalUrl = "https://api.bilibili.com/x/player/wbi/v2") {
  return { text: JSON.stringify(value), bytes: Buffer.from(""), finalUrl, contentType: "application/json" };
}
describe("spoken transcripts", () => {
  it("uses BiliNote's manual-Chinese before AI-Chinese subtitle preference", () => {
    const english = { lan: "en", ai_type: 0 }, ai = { lan: "ai-zh", ai_type: 1 }, manual = { lan: "zh-CN", ai_type: 0 };
    const original = [english, ai, manual];
    expect(rankBiliSubtitles(original)).toEqual([manual, ai, english]);
    expect(original).toEqual([english, ai, manual]);
  });
  it("preserves original text and generates valid SRT across minute/hour boundaries", () => {
    const segments = [{ start: 59.999, end: 60.123, text: "嗯，这个观点我还没有验证。" }, { start: 3600, end: 3601.25, text: "第二句话" }];
    expect(transcriptText(segments)).toBe("嗯，这个观点我还没有验证。\n第二句话");
    expect(transcriptSrt(segments)).toContain("00:00:59,999 --> 00:01:00,123");
    expect(transcriptSrt(segments)).toContain("01:00:00,000 --> 01:00:01,250");
  });
  it("rejects empty and invalid timelines instead of exporting misleading captions", () => {
    for (const segments of [[], [{ start: -1, end: 2, text: "x" }], [{ start: 4, end: 3, text: "x" }], [{ start: 0, end: 1, text: " " }]]) expect(transcriptSegments.safeParse(segments).success).toBe(false);
  });
  it("reads validated subtitle JSON without sending account cookies to the subtitle CDN", async () => {
    vi.mocked(safeFetch).mockReset();
    vi.mocked(safeFetch).mockResolvedValueOnce(fetched({ code: 0, data: [{ cid: 123 }] })).mockResolvedValueOnce(fetched({ code: 0, data: { subtitle: { subtitles: [{ lan: "zh-CN", subtitle_url: "//aisubtitle.hdslb.com/subtitle.json" }] } } })).mockResolvedValueOnce(fetched({ body: [{ from: 0, to: 2, content: "原始口播" }] }, "https://aisubtitle.hdslb.com/subtitle.json"));
    expect(await readVideoSubtitles("owner", "BV1Nyp96pEGD", new AbortController().signal)).toMatchObject({ method: "platform-subtitle", segments: [{ start: 0, end: 2, text: "原始口播" }] });
    expect(vi.mocked(safeFetch).mock.calls[2][1]?.headers).not.toHaveProperty("Cookie");
  });
  it("refuses unexpected subtitle hosts and lets the worker fall back to speech recognition", async () => {
    vi.mocked(safeFetch).mockReset();
    vi.mocked(safeFetch).mockResolvedValueOnce(fetched({ code: 0, data: [{ cid: 123 }] })).mockResolvedValueOnce(fetched({ code: 0, data: { subtitle: { subtitles: [{ lan: "zh-CN", subtitle_url: "https://127.0.0.1/private" }] } } }));
    expect(await readVideoSubtitles("owner", "BV1Nyp96pEGD", new AbortController().signal)).toBeNull();
    expect(safeFetch).toHaveBeenCalledTimes(2);
  });
});
