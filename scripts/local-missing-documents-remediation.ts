import { PrismaClient } from "@prisma/client";
import path from "node:path";
import { findLatestCompleteBackup, verifyLocalBackup } from "../lib/operations/backup";
import { defaultOperationPaths, sha256File, sqliteDatasourceUrl } from "../lib/operations/local-safety";
import { resolveBackupDirectory } from "../lib/operations/restore";
import {
  applyApprovedMissingDocumentDemoCleanup,
  createMissingDocumentsRemediationPlan,
  defaultMissingDocumentSearchRoots,
  loadMissingDocumentRecords,
  publicMissingDocumentRemediationPlan,
  rehearseMissingDocumentRemediation,
  writeMissingDocumentRemediationPlanState
} from "../lib/operations/missing-documents-remediation";

const EXPECTED_PLAN_ID = "af43b810d7896d983f4a";
const EXPECTED_RECORD_IDS = [
  "303d2d63b209",
  "70e997700cdf",
  "82be9f309dfa",
  "98fcca9a7cbb",
  "efe5d78008dc",
  "f66b9465e55c"
];

async function main() {
  const mode = process.argv[2] ?? "plan";
  if (!["plan", "rehearse", "apply"].includes(mode)) throw new Error("Use plan, rehearse or guarded apply.");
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
  await verifyLocalBackup(backupDir);

  if (mode === "apply") {
    if (!process.argv.includes("--apply") || !process.argv.includes("--i-approve-demo-cleanup")) {
      throw new Error("Active cleanup requires --apply --i-approve-demo-cleanup.");
    }
    const rehearsal = await rehearseMissingDocumentRemediation({
      backupDir,
      activeDatabasePath: paths.databasePath,
      activeStorageRoot: paths.storageRoot,
      operationStateRoot: paths.operationStateRoot
    });
    if (rehearsal.status !== "success" || rehearsal.changedRecords !== 6 || rehearsal.afterMissing !== 0 || !rehearsal.activeDatabaseUnchanged || !rehearsal.activeStorageUnchanged) {
      throw new Error("Pre-apply rehearsal did not match the approved cleanup contract.");
    }
    const result = await applyApprovedMissingDocumentDemoCleanup({
      backupDir,
      backupId: requestedId ?? path.basename(backupDir),
      activeDatabasePath: paths.databasePath,
      activeStorageRoot: paths.storageRoot,
      operationStateRoot: paths.operationStateRoot,
      expectedPlanId: EXPECTED_PLAN_ID,
      expectedRecordIds: EXPECTED_RECORD_IDS,
      expectedBranch: "main",
      expectedHead: "8715594",
      userApproval: "6 demo kaydının temizlenmesini onaylıyorum."
    });
    console.log(JSON.stringify({
      mode,
      status: result.status,
      planId: result.planId,
      backupId: result.backupId,
      removedDemoMetadata: result.removedDemoMetadata,
      beforeDocumentCount: result.beforeDocumentCount,
      afterDocumentCount: result.afterDocumentCount,
      beforeReconciliationIssues: result.beforeReconciliationIssues,
      afterReconciliationIssues: result.afterReconciliationIssues,
      activeStorageUnchanged: result.activeStorageUnchanged,
      auditCreated: result.auditCreated,
      fileOperationsPerformed: result.fileOperationsPerformed
    }, null, 2));
    return;
  }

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
