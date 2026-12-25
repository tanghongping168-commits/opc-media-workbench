import "dotenv/config";
import { restoreBackup } from "./backup-core";
import { PgToolError } from "./postgres-tools";
try {
  if (!process.argv[2])
    throw new PgToolError(
      "BUNDLE_REQUIRED",
      "Supply a completed backup bundle directory; restore always creates a new database.",
    );
  const restored = await restoreBackup(
    new URL(process.env.DATABASE_URL!),
    process.argv[2],
  );
  console.log("Restored and verified new database: " + restored.database);
  console.log(
    "Sources, rules, AI, briefings and recommendations are paused; unfinished jobs cancelled and sessions invalidated.",
  );
  console.log("Private restore report: " + restored.reportDirectory);
  if (restored.report.pendingMigrations.length)
    console.log(
      "Apply pending application migrations before starting this restored instance.",
    );
  console.log(
    "The current DATABASE_URL and original database were not changed. Review the new database before enabling individual services.",
  );
} catch (error) {
  console.error(
    error instanceof PgToolError
      ? error.message
      : "Restore did not complete. Inspect the private failure record; the original database was not changed.",
  );
  process.exitCode = 1;
}
