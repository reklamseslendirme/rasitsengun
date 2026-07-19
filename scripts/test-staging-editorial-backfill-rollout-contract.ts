import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let checks = 0;

function main() {
  const runner = readFileSync("scripts/test-staging-editorial-backfill-rollout.ts", "utf8");
  const executor = readFileSync("lib/editorial/backfill-executor.ts", "utf8");
  const types = readFileSync("lib/editorial/backfill-executor-types.ts", "utf8");
  const packageJson = readFileSync("package.json", "utf8");

  check(runner.includes("EXPECTED_MANIFEST_CHECKSUM"), "Exact manifest checksum is required.");
  check(runner.includes("EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT"), "Exact source fingerprint is required.");
  check(runner.includes("manifest.entries.length, 68"), "Entry count 68 is required.");
  check(runner.includes("snapshot.migrations, 6"), "Applied migration count 6 is required.");
  check(runner.includes("staging_editorial_item_existing_mismatch"), "Existing exact backfill guard exists.");
  check(runner.includes("defaultAclWarnings, 96"), "Default ACL warning count is pinned.");
  check(runner.includes("EDITORIAL_STAGING_BACKFILL_APPROVED"), "Staging backfill runtime approval is required.");
  check(runner.includes("EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED"), "Approval creation approval is rejected.");
  check(runner.includes("EDITORIAL_STAGING_PUBLICATION_APPROVED"), "Publication approval is rejected.");
  check(runner.includes("EDITORIAL_STAGING_AI_GENERATION_APPROVED"), "AI generation approval is rejected.");
  check(runner.includes("EDITORIAL_PRODUCTION_BACKFILL_APPROVED"), "Production backfill approval is rejected.");
  check(runner.includes("runPgDump(env, \"pre-backfill\")"), "Fresh pre-backfill dump is mandatory.");
  check(runner.includes("runDisposableAcceptance"), "Disposable restore acceptance is mandatory.");
  check(runner.includes("runDisposableAlreadyAppliedAcceptance"), "Existing exact state disposable replay is supported.");
  check(runner.includes("runPostBackfillRestore"), "Post-backfill restore is mandatory.");
  check(runner.includes("batchSize, 10"), "Batch size is exact and bounded.");
  check(runner.includes("batchCount, 7"), "Batch count is exact.");
  check(runner.includes("IN_REVIEW"), "Initial status IN_REVIEW is asserted.");
  check(runner.includes("IMPORT"), "Revision source IMPORT is asserted.");
  check(!runner.includes("editorialApproval.create"), "Runner does not create approvals.");
  check(!runner.includes("editorialPublication.create"), "Runner does not create publications.");
  check(!runner.includes(".update({") && !runner.includes(".updateMany({"), "Runner has no legacy update calls.");
  check(!runner.includes("contentScore: 100") && !runner.includes("uniquenessScore: 100"), "Runner does not force scores.");
  check(!runner.includes("console.log(env.") && !runner.includes("process.env.DIRECT_URL)"), "Runner does not log env secrets.");
  check(runner.includes("sanitize("), "Runner sanitizes command output.");
  check(runner.includes("assertPostSnapshot"), "Legacy immutability is checked.");
  check(runner.includes("staging_replay_changed_snapshot"), "Full replay no-op is checked.");
  check(runner.includes("postBackfillRestore"), "Post-backfill restore result is reported.");
  check(runner.includes("hasProductionSignal"), "Production host signal is rejected.");
  check(executor.includes("target?: EditorialBackfillExecutorTarget") || types.includes("EditorialBackfillExecutorTarget"), "Executor target type exists.");
  check(executor.includes("assertStagingExecutorEnvironment"), "Executor has staging environment guard.");
  check(executor.includes("APP_ENV=staging"), "Executor requires staging app environment.");
  check(executor.includes("Staging backfill executor rejects local database URLs"), "Staging executor rejects local DB URLs.");
  check(executor.includes("assertDisposableExecutorEnvironment"), "Disposable executor path remains present.");
  check(executor.includes("Prisma.TransactionIsolationLevel.Serializable"), "Executor uses serializable transaction.");
  check(executor.includes("TARGET_ALREADY_LINKED_CONFLICT"), "Duplicate target conflict exists.");
  check(executor.includes("EXISTING_BACKFILL_CONFLICT"), "Existing mismatch conflict exists.");
  check(executor.includes("AUDIT_WRITE_FAILED"), "Audit rollback gate exists.");
  check(!executor.includes("editorialApproval.create"), "Executor does not create approval records.");
  check(!executor.includes("editorialPublication.create"), "Executor does not create publication records.");
  check(packageJson.includes("test:staging:editorial:backfill-rollout"), "Rollout package script exists.");

  console.log(JSON.stringify({ status: "pass", checks }, null, 2));
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

main();
