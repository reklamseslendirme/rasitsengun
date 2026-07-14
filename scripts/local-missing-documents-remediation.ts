import { PrismaClient } from "@prisma/client";
import { findLatestCompleteBackup } from "../lib/operations/backup";
import { defaultOperationPaths, sha256File, sqliteDatasourceUrl } from "../lib/operations/local-safety";
import { resolveBackupDirectory } from "../lib/operations/restore";
import {
  createMissingDocumentsRemediationPlan,
  defaultMissingDocumentSearchRoots,
  loadMissingDocumentRecords,
  publicMissingDocumentRemediationPlan,
  rehearseMissingDocumentRemediation,
  writeMissingDocumentRemediationPlanState
} from "../lib/operations/missing-documents-remediation";

async function main() {
  const mode = process.argv[2] ?? "plan";
  if (!["plan", "rehearse"].includes(mode)) throw new Error("Active missing-document apply is disabled.");
  const paths = defaultOperationPaths();

  if (mode === "plan") {
    const before = await sha256File(paths.databasePath);
    const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(paths.databasePath) } } });
    try {
      const requestedId = process.argv.find((value) => value.startsWith("--backup="))?.slice("--backup=".length);
      const backupDir = requestedId
        ? await resolveBackupDirectory(paths.backupRoot, requestedId)
        : (await findLatestCompleteBackup(paths.backupRoot))?.backupDir;
      const documents = await loadMissingDocumentRecords(database);
      const searchRoots = await defaultMissingDocumentSearchRoots({ storageRoot: paths.storageRoot, backupDir });
      const plan = await createMissingDocumentsRemediationPlan({ storageRoot: paths.storageRoot, documents, searchRoots });
      await writeMissingDocumentRemediationPlanState(paths.operationStateRoot, plan);
      if (await sha256File(paths.databasePath) !== before) throw new Error("Active database changed during missing-document plan.");
      console.log(JSON.stringify(publicMissingDocumentRemediationPlan(plan), null, 2));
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
  const result = await rehearseMissingDocumentRemediation({
    backupDir,
    activeDatabasePath: paths.databasePath,
    activeStorageRoot: paths.storageRoot,
    operationStateRoot: paths.operationStateRoot
  });
  console.log(JSON.stringify(result, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Missing-document remediation operation failed.");
  process.exitCode = 1;
});
