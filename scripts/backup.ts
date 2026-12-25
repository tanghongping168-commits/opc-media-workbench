import "dotenv/config";
import { createBackup } from "./backup-core";
import { PgToolError } from "./postgres-tools";
try {
  const backup = await createBackup(
    new URL(process.env.DATABASE_URL!),
    process.argv[2],
  );
  console.log("Consistent private backup bundle created: " + backup.directory);
  console.log(
    "Verified snapshot manifest: " +
      backup.manifest.tables.length +
      " tables. Keep OPC_ENCRYPTION_KEY separately.",
  );
} catch (error) {
  console.error(
    error instanceof PgToolError
      ? error.message
      : "Backup did not complete; no success manifest was published. Check configuration and the private failure record.",
  );
  process.exitCode = 1;
}
