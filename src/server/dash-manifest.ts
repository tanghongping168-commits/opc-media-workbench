import type { UpstreamPlayback, DashTrack } from "@/contracts/playback";
function escape(value: string | number) { return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"); }
export function dashManifest(source: UpstreamPlayback, itemId: string, token: string) {
  function representation(track: DashTrack) {
    const url = "/api/videos/" + encodeURIComponent(itemId) + "/stream?token=" + encodeURIComponent(token) + "&track=" + track.id;
    return `<Representation id="${escape(track.id)}" bandwidth="${track.bandwidth}" codecs="${escape(track.codecs)}"${track.width ? ` width="${track.width}" height="${track.height}"` : ""}><BaseURL>${escape(url)}</BaseURL><SegmentBase indexRange="${escape(track.indexRange)}" indexRangeExact="true"><Initialization range="${escape(track.initialization)}"/></SegmentBase></Representation>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" mediaPresentationDuration="PT${source.duration}S" minBufferTime="PT1.5S"><Period duration="PT${source.duration}S"><AdaptationSet id="video" mimeType="video/mp4" contentType="video" segmentAlignment="true" startWithSAP="1">${source.dash?.video.map(representation).join("")}</AdaptationSet><AdaptationSet id="audio" mimeType="audio/mp4" contentType="audio" segmentAlignment="true" startWithSAP="1">${source.dash?.audio.map(representation).join("")}</AdaptationSet></Period></MPD>`;
}
