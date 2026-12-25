import type { VideoView } from "./bilibili";
export type WatchVideo = VideoView & { avatarUrl?: string | null; replies?: number; danmaku?: number };
export type WatchComment = { id: string; author: string; avatar: string | null; message: string; likes: number; at: number; pinned?: boolean; children: WatchComment[]; childCount: number };
export type CommentPage = { items: WatchComment[]; total: number; page: number; hasMore: boolean; nextCursor: string | null; notice?: string };
export type Danmaku = { id: string; time: number; mode: number; color: number; text: string };
