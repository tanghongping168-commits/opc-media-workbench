import { afterEach, beforeEach, expect, it } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const selector = fileURLToPath(new URL("../../scripts/release-select.mjs", import.meta.url));
const tmp = resolve(tmpdir());
const lock = JSON.stringify({ packages: { "node_modules/next": { version: "16.4.6" } } });
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmp, "opc-build-selection-"));
  writeFileSync(join(root, "package-lock.json"), lock);
});

afterEach(() => {
  if (dirname(root) === tmp && basename(root).startsWith("opc-build-selection-")) {
    rmSync(root, { recursive: true, force: true });
  }
});

function prepare(directory: string) {
  const standalone = join(root, directory, "standalone");
  const next = join(standalone, "node_modules", "next");
  mkdirSync(next, { recursive: true });
  writeFileSync(join(next, "package.json"), JSON.stringify({ version: "16.4.6" }));
  writeFileSync(join(standalone, "server.js"), "// disposable fixture");
  writeFileSync(join(standalone, "opc-release.json"), JSON.stringify({ lockSha256: createHash("sha256").update(lock).digest("hex") }));
}

const choose = (...args: string[]) => spawnSync(process.execPath, [selector, ...args], { cwd: root, encoding: "utf8", windowsHide: true });
const selection = () => JSON.parse(readFileSync(join(root, ".local", "production-build.json"), "utf8"));

it("keeps the previously verified Web build available after activating a candidate", () => {
  prepare(".next-first");
  prepare(".next-second");
  expect(choose("activate", ".next-first").status).toBe(0);
  expect(choose("activate", ".next-second").status).toBe(0);
  expect(choose("activate", ".next-second").status).toBe(0);
  expect(selection()).toMatchObject({ directory: ".next-second", previousDirectory: ".next-first" });
  expect(choose("rollback").status).toBe(0);
  expect(selection()).toMatchObject({ directory: ".next-first", previousDirectory: ".next-second" });
});

it("leaves the active selection intact when the rollback candidate contains private files", () => {
  prepare(".next-first");
  prepare(".next-second");
  expect(choose("activate", ".next-first").status).toBe(0);
  expect(choose("activate", ".next-second").status).toBe(0);
  writeFileSync(join(root, ".next-first", "standalone", ".env"), "FIXTURE=true");
  expect(choose("rollback").stderr).toMatch(/contains private project files/);
  expect(selection().directory).toBe(".next-second");
});
