// Adapted from BiliNote@90940fde4d224d0f69ad99674f4af0a1ea52d3c4,
// backend/app/downloaders/bilibili_subtitle.py::_pick (MIT).
// Copyright (c) 2024 Jeffery Huang. Full notice: third_party/BiliNote/LICENSE.
// Ported to TypeScript; return all ranked tracks so an inaccessible first track
// can fall back to another track without accepting unvalidated URLs.
export function rankBiliSubtitles<T extends { lan: string; ai_type?: number }>(subtitles: T[]): T[] {
  const isChinese = (track: T) => track.lan.toLowerCase().startsWith("zh") || track.lan.toLowerCase() === "ai-zh";
  const rank = (track: T) => isChinese(track) ? (!track.ai_type ? 0 : 1) : 2;
  return [...subtitles].sort((a, b) => rank(a) - rank(b));
}
