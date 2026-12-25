import { join, resolve } from "node:path";

export function projectRoot() {
  return resolve(/* turbopackIgnore: true */ process.env.OPC_PROJECT_ROOT || process.cwd());
}

export function localStateDirectory() {
  return resolve(/* turbopackIgnore: true */ process.env.OPC_STATE_DIR || join(projectRoot(), ".local"));
}
