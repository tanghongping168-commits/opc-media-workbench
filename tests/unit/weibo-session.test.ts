import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, unlink, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readWeiboJson, saveWeiboSession, weiboSession } from "@/server/weibo-session";
import { safeFetch } from "@/server/extraction/safe-fetch";
vi.mock("@/server/extraction/safe-fetch", () => ({ safeFetch: vi.fn() }));
let root: string, local: string;
beforeEach(async () => {
  vi.resetAllMocks();
  root = await mkdtemp(join(tmpdir(), "opc-weibo-test-"));
  local = join(root, ".local");
  await mkdir(local);
  vi.stubEnv("OPC_PROJECT_ROOT", root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const name of await readdir(local)) await unlink(join(local, name));
  await rmdir(local);
  await rmdir(root);
});
describe("Local Weibo connection", () => {
  it("keeps a legacy connection readable only by its existing owner", async () => {
    await writeFile(join(local, "weibo-connection.json"), JSON.stringify({ ownerId: "owner-a" }));
    await writeFile(join(local, "weibo-cookies.json"), JSON.stringify({ SUB: "test-legacy-token" }));
    expect(await weiboSession("owner-a")).toEqual({ SUB: "test-legacy-token" });
    expect(await weiboSession("owner-b")).toBeNull();
    await expect(saveWeiboSession("owner-b", { SUB: "test-only-token" })).rejects.toMatchObject({ code: "WEIBO_SESSION_OWNED" });
    await saveWeiboSession("owner-a", { fromLocalFile: true });
    expect(await weiboSession("owner-a")).toEqual({ SUB: "test-legacy-token" });
  });
  it("rejects header injection and excludes unrelated cookie fields", async () => {
    await expect(saveWeiboSession("owner", { SUB: "token\r\nHost:evil.test" })).rejects.toThrow();
    await saveWeiboSession("owner", { SUB: "test-only-token", WBPSESS: "test-only-session", unrelated: "not-stored" });
    expect(await weiboSession("owner")).toEqual({ SUB: "test-only-token", WBPSESS: "test-only-session" });
  });
  it("publishes one complete owner-bound record for concurrent first saves", async () => {
    const owners = ["owner-a", "owner-b"];
    const results = await Promise.allSettled(owners.map(owner => saveWeiboSession(owner, { SUB: "fixture-" + owner })));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const state = JSON.parse(await readFile(join(local, "weibo-session.json"), "utf8"));
    expect(state.cookies.SUB).toBe("fixture-" + state.ownerId);
    const other = owners.find(owner => owner !== state.ownerId)!;
    expect(await weiboSession(other)).toBeNull();
    await saveWeiboSession(state.ownerId, { SUB: "fixture-updated" });
    expect(await weiboSession(state.ownerId)).toEqual({ SUB: "fixture-updated" });
    expect(await readdir(local)).toEqual(["weibo-session.json"]);
  });
  it("only sends cookies to the fixed official API and disables redirects", async () => {
    await saveWeiboSession("owner", { SUB: "test-only-token" });
    vi.mocked(safeFetch).mockResolvedValue({ text: '{"ok":1}', bytes: Buffer.from("{}"), contentType: "application/json", finalUrl: "https://weibo.com/ajax/profile/info?uid=123456" });
    expect(await readWeiboJson("owner", "/profile/info?uid=123456")).toEqual({ ok: 1 });
    expect(safeFetch).toHaveBeenCalledWith("https://weibo.com/ajax/profile/info?uid=123456", expect.objectContaining({ redirects: 4, headers: expect.objectContaining({ Cookie: "SUB=test-only-token" }) }));
    await expect(readWeiboJson("owner", "https://evil.test/")).rejects.toMatchObject({ code: "WEIBO_PATH_INVALID" });
  });
});
