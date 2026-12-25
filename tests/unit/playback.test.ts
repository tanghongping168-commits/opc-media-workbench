import { describe, expect, it } from "vitest";
import { mediaChunkRange, mediaRange, mediaUrl } from "@/server/media-stream";
import { parseBiliDash, parseBiliPlayback, parseDouyinPlayback } from "@/server/playback-sources";
import { dashManifest } from "@/server/dash-manifest";
const bili = { quality: 64, timelength: 120000, format: "mp4720", accept_quality: [120, 80, 64, 16], durl: [{ url: "https://upos-sz-mirrorcosov.bilivideo.com/video.mp4?deadline=9999999999", backup_url: null }] };
describe("native playback sources and byte ranges", () => {
  it("reports the actual delivered quality instead of claiming the requested 1080P", () => {
    expect(parseBiliPlayback(bili, 1920, 1080)).toMatchObject({ quality: "64", label: "720P", duration: 120, qualities: [{ id: "64", label: "720P" }, { id: "16", label: "360P" }] });
  });
  it("preserves portrait dimensions and refuses unsupported multipart or FLV sources", () => {
    expect(parseBiliPlayback(bili, 1080, 1920)).toMatchObject({ width: 1080, height: 1920 });
    expect(() => parseBiliPlayback({ ...bili, format: "flv720" }, 1920, 1080)).toThrow();
    expect(() => parseBiliPlayback({ ...bili, durl: [bili.durl[0], bili.durl[0]] }, 1920, 1080)).toThrow();
  });
  it("restricts media hosts and rejects injected credentials and ports", () => {
    expect(mediaUrl("https://upos-hz-mirrorakam.akamaized.net/a.mp4").hostname).toBe("upos-hz-mirrorakam.akamaized.net");
    for (const url of ["https://bilivideo.com.evil.test/a", "https://evil@bilivideo.com/a", "https://127.0.0.1/a", "https://example.akamaized.net/a", "https://bilivideo.com:8000/a", "file:///secret"]) expect(() => mediaUrl(url)).toThrow();
  });
  it("allows seeking and suffix ranges but refuses reversed or multiple ranges", () => {
    for (const range of [null, "bytes=0-", "bytes=100-200", "bytes=-500"]) expect(mediaRange(range)).toBe(range);
    for (const range of ["bytes=200-100", "bytes=0-1,3-5", "bytes=-", "bytes=-0", "bytes=99999999999999999999-", "items=0-5"]) expect(() => mediaRange(range)).toThrow();
  });
  it("bounds long MP4 requests while preserving small DASH ranges and suffix requests", () => {
    expect(mediaChunkRange("bytes=0-")).toBe("bytes=0-8388607");
    expect(mediaChunkRange("bytes=10000000-")).toBe("bytes=10000000-18388607");
    expect(mediaChunkRange("bytes=10000000-90000000")).toBe("bytes=10000000-90000000");
    expect(mediaChunkRange("bytes=100-200")).toBe("bytes=100-200");
    expect(mediaChunkRange("bytes=-500")).toBe("bytes=-500");
    expect(mediaChunkRange(null)).toBeNull();
  });
  it("selects real Douyin portrait variants and checks the video identity", () => {
    const raw = { status_code: 0, aweme_detail: { aweme_id: "7643381437923921275", video: { width: 720, height: 1280, duration: 15000, play_addr: { url_list: ["https://v26-web.douyinvod.com/720.mp4"], width: 720, height: 1280 }, bit_rate: [{ play_addr: { url_list: ["https://v26-web.douyinvod.com/360.mp4"], width: 360, height: 640 } }] } } };
    expect(parseDouyinPlayback(raw, raw.aweme_detail.aweme_id, "best")).toMatchObject({ quality: "720", width: 720, height: 1280, duration: 15 });
    expect(parseDouyinPlayback(raw, raw.aweme_detail.aweme_id, "360")).toMatchObject({ quality: "360", width: 360, height: 640 });
    expect(() => parseDouyinPlayback(raw, "7643381437923921276", "best")).toThrow();
  });
  it("selects the highest actually delivered DASH representation and preserves separate audio", () => {
    const track = (id: number, width: number, height: number) => ({ id, width, height, bandwidth: id * 10000, codecs: "avc1.640033", baseUrl: "https://upos-sz-mirrorcosov.bilivideo.com/" + id + ".m4s", SegmentBase: { Initialization: "0-1000", indexRange: "1001-2000" } });
    const raw = { timelength: 100000, dash: { video: [track(16, 640, 360), track(120, 3840, 2160), track(80, 1920, 1080)], audio: [{ ...track(30280, 0, 0), codecs: "mp4a.40.2" }] } };
    const source = parseBiliDash(raw);
    expect(source).toMatchObject({ type: "dash", quality: "120", label: "4K", width: 3840, height: 2160, dash: { audio: [{ id: "a30280" }] } });
    expect(parseBiliDash(raw, "80").quality).toBe("80");
    const manifest = dashManifest(source, "owned-item", "test-token");
    expect(manifest).toContain("indexRange=\"1001-2000\"");
    expect(manifest).toContain("/api/videos/owned-item/stream?token=test-token&amp;track=v120");
    expect(manifest).not.toContain("bilivideo.com");
    expect(() => parseBiliDash({ ...raw, is_drm: true })).toThrow();
  });
});
