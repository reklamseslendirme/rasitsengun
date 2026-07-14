import { findLatestCompleteBackup, verifyLocalBackup } from "../lib/operations/backup";
import { defaultOperationPaths } from "../lib/operations/local-safety";
import { rehearseLocalRestore, resolveBackupDirectory } from "../lib/operations/restore";

async function main() {
  const mode = process.argv[2] ?? "verify";
  if (!['verify', 'rehearse'].includes(mode)) throw new Error("Apply mode is disabled. Use verify or rehearse.");
  const paths = defaultOperationPaths();
  const requestedId = process.argv.find((value) => value.startsWith("--backup="))?.slice("--backup=".length);
  const backupDir = requestedId
    ? await resolveBackupDirectory(paths.backupRoot, requestedId)
    : (await findLatestCompleteBackup(paths.backupRoot))?.backupDir;
  if (!backupDir) throw new Error("No complete local backup is available.");

  if (mode === "verify") {
    const result = await verifyLocalBackup(backupDir);
    console.log(JSON.stringify({ mode, status: "success", verifiedFiles: result.verifiedFiles, createdAt: result.manifest.createdAt }, null, 2));
    return;
  }
  const result = await rehearseLocalRestore({ backupDir, operationStateRoot: paths.operationStateRoot });
  console.log(JSON.stringify({ mode, status: result.status, tempCleaned: result.tempCleaned, tableCount: Object.keys(result.tableCounts).length }, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Local restore operation failed.");
  process.exitCode = 1;
});
