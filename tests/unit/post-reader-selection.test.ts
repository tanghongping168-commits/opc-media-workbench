import { describe, expect, it } from "vitest";
import { postSelectionHref, readPostSelection } from "@/lib/post-reader-selection";
describe("Direct links to post platforms and accounts", () => {
  it("opens a Weibo account without relying on collapsed navigation or browser memory", () => {
    const selection = { sourceId: "weibo-owner-source", folder: "", platform: "weibo" };
    expect(readPostSelection(new URLSearchParams(postSelectionHref("?view=videos", selection).split("?")[1]))).toEqual(selection);
  });
  it("clears a prior account and category when changing platforms", () => {
    const href = postSelectionHref("?view=posts&source=x-account&folder=AI&platform=x", { sourceId: "", folder: "", platform: "weibo" });
    expect(href).toBe("/feed?view=posts&platform=weibo");
    expect(readPostSelection(new URLSearchParams(href.split("?")[1]))).toEqual({ sourceId: "", folder: "", platform: "weibo" });
  });
  it("encodes category names and handles unsupported platform values", () => {
    const href = postSelectionHref("?view=posts", { sourceId: "", folder: "理财 & 认知", platform: "weibo" });
    expect(readPostSelection(new URLSearchParams(href.split("?")[1])).folder).toBe("理财 & 认知");
    expect(readPostSelection(new URLSearchParams("platform=unsupported")).platform).toBe("all");
  });
});
