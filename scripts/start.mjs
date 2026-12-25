import "dotenv/config";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { activeBuildDirectory, verifyPreparedBuild } from "./release-build.mjs";
const host = process.env.OPC_HOST || "127.0.0.1";
if (process.env.OPC_TRUSTED_PROXY === "1" && !["127.0.0.1", "::1"].includes(host)) {
  throw new Error("Trusted proxy mode requires the Web server to listen on 127.0.0.1 or ::1.");
}
process.env.OPC_PROJECT_ROOT = resolve(".");
process.env.HOSTNAME = host;
await import(pathToFileURL(verifyPreparedBuild(activeBuildDirectory())).href);
