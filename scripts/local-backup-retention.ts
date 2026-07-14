import { planBackupRetention } from "../lib/operations/backup-retention";
import { assertLocalOperationsEnvironment, defaultOperationPaths } from "../lib/operations/local-safety";

async function main() {
  assertLocalOperationsEnvironment();
  const plan = await planBackupRetention(defaultOperationPaths().backupRoot);
  console.log(JSON.stringify({
    retainedCount: plan.retained.length,
    deletionCandidateCount: plan.deletionCandidates.length,
    incompleteCount: plan.incomplete.length,
    corruptCount: plan.corrupt.length,
    totalBytes: plan.totalBytes,
    reclaimableBytes: plan.reclaimableBytes,
    writesPerformed: plan.writesPerformed
  }, null, 2));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Backup retention planning failed.");
  process.exitCode = 1;
});
