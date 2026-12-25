import { activatePreparedBuild, readBuildSelection, rollbackPreparedBuild, verifyPreparedBuild } from "./release-build.mjs";

try {
  const [action, directory, ...extra] = process.argv.slice(2);
  if (action === "activate" && directory && !extra.length) {
    console.log("Selected Web build: " + activatePreparedBuild(directory));
  } else if (action === "rollback" && !directory) {
    console.log("Selected Web build: " + rollbackPreparedBuild());
  } else if (action === "status" && !directory) {
    const selection = readBuildSelection();
    verifyPreparedBuild(selection.directory);
    console.log(JSON.stringify(selection));
  } else {
    throw new Error("Usage: npm run release:activate -- <.next-directory>, npm run release:rollback, or npm run release:status");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Unable to select the Web build.");
  process.exitCode = 1;
}
