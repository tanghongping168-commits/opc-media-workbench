export type Playback = {
  src: string;
  quality: string;
  label: string;
  width: number;
  height: number;
  duration: number;
  qualities: { id: string; label: string }[];
  expiresAt: number;
  type?: "mp4" | "dash";
};
export type DashTrack = { id: string; urls: string[]; bandwidth: number; codecs: string; width?: number; height?: number; initialization: string; indexRange: string };
export type UpstreamPlayback = Omit<Playback, "src" | "expiresAt"> & { urls: string[]; dash?: { video: DashTrack[]; audio: DashTrack[] } };
