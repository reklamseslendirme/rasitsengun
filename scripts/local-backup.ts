import { createLocalBackup, planLocalBackup } from "../lib/operations/backup";
import { defaultOperationPaths } from "../lib/operations/local-safety";

async function main() {
  const mode = process.argv[2] ?? "plan";
  const paths = defaultOperationPaths();
  if (mode === "plan") {
    const plan = await planLocalBackup(paths);
    console.log(JSON.stringify({ mode, ...plan }, null, 2));
    return;
  }
  if (mode !== "create") throw new Error("Use plan or create.");
  const result = await createLocalBackup(paths);
  console.log(JSON.stringify({
    mode,
    backupId: result.backupId,
    status: result.manifest.status,
    databaseSize: result.manifest.databaseSize,
    storageFileCount: result.manifest.storageFileCount,
    storageTotalBytes: result.manifest.storageTotalBytes
  }, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Local backup operation failed.");
  process.exitCode = 1;
});
