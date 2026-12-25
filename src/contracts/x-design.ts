// UI design vocabulary only. No remote request or subscription is created.
export const xPostKinds = [
  { id: "original", label: "原创" }, { id: "quote", label: "引用" },
  { id: "reply", label: "回复" }, { id: "repost", label: "转发" },
] as const;
export const xMediaKinds = [
  { id: "text", label: "纯文字" }, { id: "photo", label: "图片" },
  { id: "video", label: "视频" }, { id: "gif", label: "GIF" },
] as const;
export type XPostKind = typeof xPostKinds[number]["id"];
export type XMediaKind = typeof xMediaKinds[number]["id"];
export type XDesignSettings = { account: string; postKinds: XPostKind[]; mediaKinds: XMediaKind[]; days: number; interval: number };
export const xDesignDefaults: XDesignSettings = { account: "sunyuchentron", postKinds: ["original", "quote"], mediaKinds: ["text", "photo", "video", "gif"], days: 30, interval: 60 };
