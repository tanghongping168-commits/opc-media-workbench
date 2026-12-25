import { z } from "zod";
export const transcriptSegment = z.object({ start: z.number().finite().nonnegative(), end: z.number().finite().positive(), text: z.string().trim().min(1).max(20000) }).refine(value => value.end > value.start);
export const transcriptSegments = z.array(transcriptSegment).min(1).max(50000);
export type TranscriptSegment = z.infer<typeof transcriptSegment>;
export type TranscriptView = {
  transcript: { id: string; text: string; segments: TranscriptSegment[]; method: string; language: string; createdAt: string } | null;
  job: { id: string; status: string; phase: string; errorMessage: string | null; message: string | null } | null;
};
export function transcriptText(segments: TranscriptSegment[]) { return segments.map(segment => segment.text).join("\n"); }
export function timestamp(seconds: number, srt = false) {
  const ms = Math.max(0, Math.round(seconds * 1000)), total = Math.floor(ms / 1000);
  const result = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map(value => String(value).padStart(2, "0")).join(":");
  return result + (srt ? "," + String(ms % 1000).padStart(3, "0") : "");
}
export function transcriptSrt(segments: TranscriptSegment[]) {
  return segments.map((segment, i) => `${i + 1}\n${timestamp(segment.start, true)} --> ${timestamp(segment.end, true)}\n${segment.text}`).join("\n\n") + "\n";
}
