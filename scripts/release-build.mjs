import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const buildRecord = ".local/production-build.json";

export function readBuildSelection() {
  return existsSync(buildRecord) ? JSON.parse(readFileSync(buildRecord, "utf8")) : { directory: ".next" };
}

export function activeBuildDirectory() {
  return process.env.OPC_BUILD_DIR || readBuildSelection().directory;
}

export function resolveStandalone(directory) {
  if (typeof directory !== "string" || !/^\.next(?:-[a-z0-9-]+)?$/.test(directory)) {
    throw new Error("Build directory must be a .next directory inside the project.");
  }
  return resolve(directory, "standalone");
}

export function bundledPrivateEntries(standalone) {
  return readdirSync(standalone).filter(name => /^(?:\.env(?:\.|$)|\.local$|\.git$)/i.test(name));
}

function dependencyFingerprint(standalone) {
  const lockBytes = readFileSync("package-lock.json");
  const lock = JSON.parse(lockBytes);
  const expected = lock.packages["node_modules/next"].version;
  const bundled = JSON.parse(readFileSync(join(standalone, "node_modules/next/package.json"), "utf8")).version;
  if (bundled !== expected) throw new Error("The production build uses an outdated Next.js version. Run npm ci and npm run build.");
  return createHash("sha256").update(lockBytes).digest("hex");
}

export function markPreparedBuild(directory) {
  const standalone = resolveStandalone(directory);
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  for (const name of ["better-auth", "@prisma/client", "@prisma/adapter-pg", "react", "react-dom"]) {
    const installed = JSON.parse(readFileSync(join("node_modules", name, "package.json"), "utf8")).version;
    if (installed !== lock.packages["node_modules/" + name].version) throw new Error(`Installed ${name} does not match the lockfile. Run npm ci and npm run build.`);
  }
  writeFileSync(join(standalone, "opc-release.json"), JSON.stringify({
    lockSha256: dependencyFingerprint(standalone),
  }));
}

export function verifyPreparedBuild(directory) {
  const standalone = resolveStandalone(directory);
  const entry = join(standalone, "server.js");
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(join(standalone, "opc-release.json"), "utf8"));
  } catch {
    throw new Error("This production build has not been prepared. Run npm run build.");
  }
  if (bundledPrivateEntries(standalone).length) throw new Error("The production build contains private project files. Run npm run build to prepare a clean package.");
  if (receipt?.lockSha256 !== dependencyFingerprint(standalone)) {
    throw new Error("Dependencies changed since the production build. Run npm ci and npm run build.");
  }
  if (!statSync(entry, { throwIfNoEntry: false })?.isFile()) throw new Error("The production build is missing its server entry. Run npm run build.");
  return entry;
}

export function activatePreparedBuild(directory) {
  verifyPreparedBuild(directory);
  let previousDirectory;
  try {
    const current = readBuildSelection();
    const previous = current.directory === directory ? current.previousDirectory : current.directory;
    if (previous && previous !== directory) {
      verifyPreparedBuild(previous);
      previousDirectory = previous;
    }
  } catch { /* An invalid or incompatible predecessor cannot be a rollback target. */ }
  mkdirSync(".local", { recursive: true });
  const temporary = buildRecord + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, JSON.stringify({ directory, previousDirectory, activatedAt: new Date().toISOString() }));
    renameSync(temporary, buildRecord);
  } finally {
    rmSync(temporary, { force: true });
  }
  return directory;
}

export function rollbackPreparedBuild() {
  const { directory, previousDirectory } = readBuildSelection();
  if (!previousDirectory || previousDirectory === directory) throw new Error("No previous compatible Web build was recorded.");
  return activatePreparedBuild(previousDirectory);
}
