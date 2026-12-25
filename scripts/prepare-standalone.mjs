import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { activatePreparedBuild, bundledPrivateEntries, markPreparedBuild, resolveStandalone } from "./release-build.mjs";
const buildDirectory = process.env.OPC_BUILD_DIR || ".next";
const standalone = resolveStandalone(buildDirectory);
if (!existsSync(join(standalone, "server.js"))) throw new Error("Standalone production server was not generated.");
if (realpathSync(standalone) !== resolve(realpathSync("."), buildDirectory, "standalone")) {
  throw new Error("Refusing to prepare a linked build outside the expected workspace path.");
}
// Read/write avoids the native recursive-copy failure seen under this Windows Unicode workspace.
function copyTree(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (entry.isDirectory()) copyTree(join(source, entry.name), join(destination, entry.name));
    else if (entry.isFile()) writeFileSync(join(destination, entry.name), readFileSync(join(source, entry.name)));
    else throw new Error("Unexpected asset link: " + entry.name);
  }
}
copyTree(join(buildDirectory, "static"), join(standalone, buildDirectory, "static"));
if (existsSync("public")) copyTree("public", join(standalone, "public"));
// Playwright loads its registry and injected scripts dynamically; Next's file tracing misses them.
copyTree("node_modules/playwright-core", join(standalone, "node_modules/playwright-core"));
// Next copies loaded .env files independently of tracing. Apply the same final
// boundary to local state and repository metadata even when tracer globs miss them.
for (const name of bundledPrivateEntries(standalone)) {
  const target = join(standalone, name);
  rmSync(target, { recursive: lstatSync(target).isDirectory() });
}
markPreparedBuild(buildDirectory);
// Preview/acceptance builds must not change which package the main service starts.
if (process.env.OPC_ACTIVATE_BUILD !== "0") activatePreparedBuild(buildDirectory);
console.log("Standalone production assets prepared.");
