import { describe, expect, it } from "vitest";
import { changeFolderExpansion, FOLDER_EXPANSION_TTL, readFolderExpansions } from "@/lib/folder-expansion";

describe("classification folder memory", () => {
  const now = 1_800_000_000_000;
  const bili = JSON.stringify(["category", "bilibili", "AI 博主"]);
  const douyin = JSON.stringify(["category", "douyin", "AI 博主"]);
  it("starts collapsed and ignores corrupt browser preferences", () => {
    for (const raw of [null, "", "invalid", "[]", "null", '"text"', '{"a":"9999999999999"}', '{"a":1e99}']) {
      expect(readFolderExpansions(raw, now)).toEqual({});
    }
  });
  it("retains manual openings until the exact 30 minute boundary without renewing on read", () => {
    const stored = changeFolderExpansion(null, bili, true, now);
    expect(readFolderExpansions(stored, now)[bili]).toBe(now + FOLDER_EXPANSION_TTL);
    expect(readFolderExpansions(stored, now + FOLDER_EXPANSION_TTL - 1)[bili]).toBe(now + FOLDER_EXPANSION_TTL);
    expect(readFolderExpansions(stored, now + FOLDER_EXPANSION_TTL)).toEqual({});
  });
  it("keeps different branches independent and prunes expired entries on the next action", () => {
    const first = changeFolderExpansion(null, bili, true, now);
    const second = changeFolderExpansion(first, douyin, true, now + 1000);
    const closed = changeFolderExpansion(second, bili, false, now + 2000);
    expect(readFolderExpansions(closed, now + 2000)).toEqual({ [douyin]: now + 1000 + FOLDER_EXPANSION_TTL });
    const reopened = changeFolderExpansion(second, bili, true, now + FOLDER_EXPANSION_TTL);
    expect(readFolderExpansions(reopened, now + FOLDER_EXPANSION_TTL)).toEqual({
      [bili]: now + 2 * FOLDER_EXPANSION_TTL, [douyin]: now + 1000 + FOLDER_EXPANSION_TTL,
    });
    expect(JSON.parse(changeFolderExpansion(second, "another", false, now + FOLDER_EXPANSION_TTL + 1000))).toEqual({});
  });
});
