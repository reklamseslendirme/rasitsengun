import { PrismaClient } from "@prisma/client";
import { findLatestCompleteBackup } from "../lib/operations/backup";
import { defaultOperationPaths, sha256File, sqliteDatasourceUrl } from "../lib/operations/local-safety";
import { resolveBackupDirectory } from "../lib/operations/restore";
import { createStoragePathRepairPlan, publicStoragePathRepairPlan, rehearseStoragePathRepair, writeStoragePathRepairPlanState } from "../lib/operations/storage-path-repair";

async function main() {
  const mode = process.argv[2] ?? "plan";
  if (!['plan', 'rehearse'].includes(mode)) throw new Error("Active path repair apply is disabled.");
  const paths = defaultOperationPaths();
  if (mode === "plan") {
    const before = await sha256File(paths.databasePath);
    const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(paths.databasePath) } } });
    try {
      const documents = await database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
      const plan = await createStoragePathRepairPlan({ storageRoot: paths.storageRoot, documents });
      await writeStoragePathRepairPlanState(paths.operationStateRoot, plan);
      if (await sha256File(paths.databasePath) !== before) throw new Error("Active database changed during plan.");
      console.log(JSON.stringify(publicStoragePathRepairPlan(plan), null, 2));
    } finally {
      await database.$disconnect();
    }
    return;
  }
  const requestedId = process.argv.find((value) => value.startsWith("--backup="))?.slice("--backup=".length);
  const backupDir = requestedId
    ? await resolveBackupDirectory(paths.backupRoot, requestedId)
    : (await findLatestCompleteBackup(paths.backupRoot))?.backupDir;
  if (!backupDir) throw new Error("No complete local backup is available.");
  const result = await rehearseStoragePathRepair({
    backupDir,
    activeDatabasePath: paths.databasePath,
    activeStorageRoot: paths.storageRoot,
    operationStateRoot: paths.operationStateRoot
  });
  console.log(JSON.stringify(result, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Storage path repair operation failed.");
  process.exitCode = 1;
});
