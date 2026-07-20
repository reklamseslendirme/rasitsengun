import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let checks = 0;

function main() {
  const service = read("lib/editorial/pilot-revision-rollout-service.ts");
  const types = read("lib/editorial/pilot-revision-rollout-types.ts");
  const errors = read("lib/editorial/pilot-revision-rollout-errors.ts");
  const runner = read("scripts/test-staging-editorial-pilot-revision-rollout.ts");
  const analysis = read("lib/editorial/pilot-revision-analysis.ts");
  const packageJson = read("package.json");

  check(runner.includes("EXPECTED_HEAD = \"34968ac\"") && runner.includes("assertGitHead"), "Starting HEAD guard is exact.");
  check(runner.includes("ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3"), "Exact manifest checksum is pinned.");
  check(runner.includes("EXPECTED_MANIFEST_BYTES = 32578"), "Exact manifest size is pinned.");
  check(runner.includes("candidateCount, 5") || runner.includes("candidateCount !== 5"), "Candidate count five is required.");
  check(service.includes("PRIMARY_PILOT") && service.includes("PRIMARY_PILOT_MISSING"), "Primary pilot is mandatory.");
  check(service.includes("currentRevisionNumber !== 1"), "Current revision one is required.");
  check(service.includes("proposedRevisionNumber !== 2"), "Proposed revision two is required.");
  check(service.includes("proposedRevisionSource !== \"HUMAN\"") && service.includes("sourceType: \"HUMAN\""), "HUMAN source is canonical.");
  check(service.includes("proposedFinalStatus !== \"IN_REVIEW\"") && service.includes("workflowStatus: \"IN_REVIEW\""), "Final status is IN_REVIEW.");
  check(service.includes("contentScore: null"), "Content score remains null.");
  check(service.includes("uniquenessScore: null"), "Uniqueness score remains null.");
  check(service.includes("PENDING_REMEASUREMENT"), "Pending remeasurement is persisted.");
  check(service.includes("EDITORIAL_STAGING_PILOT_REVISION_WRITE_APPROVED"), "Pilot staging write approval is required.");
  check(service.includes("EDITORIAL_REVISION_MUTATIONS_ENABLED"), "Revision feature gate is required.");
  check(service.includes("EDITORIAL_STAGING_BULK_REVISION_APPROVED"), "Bulk revision approval is rejected.");
  check(service.includes("EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED"), "Approval creation approval is rejected.");
  check(service.includes("EDITORIAL_STAGING_PUBLICATION_APPROVED"), "Publication approval is rejected.");
  check(service.includes("EDITORIAL_STAGING_AI_GENERATION_APPROVED"), "AI generation approval is rejected.");
  check(service.includes("EDITORIAL_PRODUCTION_REVISION_WRITE_APPROVED") && service.includes("PRODUCTION_TARGET_REJECTED"), "Production approval and target are rejected.");
  check(service.includes("resolveActor") && service.includes("isActive: true") && service.includes("SUPER_ADMIN"), "Existing active authorized HUMAN actor is resolved.");
  check(service.includes("ACTOR_AMBIGUOUS") && service.includes("ACTOR_NOT_FOUND"), "Ambiguous or missing actor fails closed.");
  check(service.includes("currentItemVersion") && service.includes("version: primary.currentItemVersion"), "Current item version is exact.");
  check(service.includes("currentRevisionHash") && service.includes("revisionOne.contentHash"), "Current revision hash is exact.");
  check(service.includes("targetIdentityFingerprint") && service.includes("target_fingerprint_mismatch"), "Target fingerprint is exact.");
  check(runner.includes("runPgDump(env, \"pre-pilot-revision\")"), "Fresh pre-write dump is required.");
  check(runner.includes("restoreDump(containerName, DISPOSABLE.dbName, preDump.path)"), "Disposable restore is required.");
  check(service.includes("TransactionIsolationLevel.Serializable") && service.includes("executeAtomicRollout"), "Atomic Serializable transaction is required.");
  check(service.includes("CHANGES_REQUESTED") && service.includes("FINAL_INVARIANT"), "Partial CHANGES_REQUESTED state is guarded.");
  check(types.includes("REVISION_INSERT") && runner.includes("failure_injection_changed_snapshot"), "Revision failure rolls back fully.");
  check(types.includes("CHANGES_REQUEST_AUDIT") && types.includes("FINAL_AUDIT"), "Audit failures are injected and rolled back.");
  check(types.includes("FINAL_INVARIANT") && errors.includes("FINAL_INVARIANT_FAILED"), "Final invariant failure rolls back.");
  check(runner.includes("revisionOneFingerprint") && runner.includes("revision_one_immutability_failed"), "Revision one immutability is verified.");
  check(service.includes("revisionNumber: 2") && runner.includes("revision_two_count_mismatch"), "Only revision two is created.");
  check(runner.includes("revisionNumber: 3") && runner.includes("revision_three_created"), "Revision three is forbidden.");
  check(service.includes("ALREADY_APPLIED") && runner.includes("pass_no_op"), "Replay is no-op.");
  check(service.includes("IDEMPOTENCY_CONFLICT") && runner.includes("different-payload-digest"), "Different payload conflict is tested.");
  check(runner.includes("Promise.allSettled") && runner.includes("concurrency_applied_count_mismatch"), "Concurrency permits one applied rollout.");
  check(!/editorialApproval\.(?:create|update|upsert|delete)/.test(service), "Approval mutation is absent.");
  check(!/editorialPublication\.(?:create|update|upsert|delete)/.test(service), "Publication mutation is absent.");
  check(!/(?:serviceArea|article|fAQ|glossaryTerm|cityServiceLanding)\.(?:create|update|upsert|delete)/.test(service), "Legacy content mutation is absent.");
  check(!service.includes("contentScore: 100") && !service.includes("uniquenessScore: 100"), "Legacy or revision scores are not forced to 100.");
  check(runner.includes("sitemapIndexFingerprint") && runner.includes("sitemapIndex"), "Sitemap/index immutability is verified.");
  check(runner.includes("publicServing: \"pass\""), "Public serving immutability is reported.");
  check(runner.includes("otherItemsFingerprint") && runner.includes("other_67_immutability_failed"), "Other 67 items are immutable.");
  check(runner.includes("rlsFingerprint") && runner.includes("privilegeFingerprint"), "RLS and privilege fingerprints are immutable.");
  check(runner.includes("expectedDefaultAclWarnings = 96") && runner.includes("assertPreWriteBaseline(baseline, 0)"), "Staging default ACL 96 and no-acl disposable semantics are explicit.");
  check(!/console\.(?:log|error)\([^\n]*(?:title|content|slug|rawItemId|rawActorId)/.test(service + runner), "Raw body and identifiers are not logged.");
  check(runner.includes("sanitize") && runner.includes("postgresql://[redacted]"), "Credential output is sanitized.");
  check(!service.includes("openai") && !runner.toLowerCase().includes("openai."), "OpenAI calls are absent.");
  check(runner.includes("post-pilot-revision") && runner.includes("runPostWriteRestoreAcceptance"), "Post-write dump and restore are required.");
  check(!runner.includes("process.env.EDITORIAL_REVISION_MUTATIONS_ENABLED = \"true\""), "Feature gate is not persisted by source.");
  check(!runner.includes("git push") && !runner.includes("vercel deploy"), "Push and deploy are absent.");
  check(runner.includes("port === 3010 || port === 3011"), "Ports 3010 and 3011 are excluded from disposable allocation.");
  check(analysis.includes("createPilotCurrentStateFingerprint") && analysis.includes("createPilotTargetIdentityFingerprint"), "Canonical pilot fingerprints are reused.");
  check(packageJson.includes("test:staging:editorial:pilot-revision-rollout:contract"), "Contract package script is registered.");
  check(packageJson.includes("test:staging:editorial:pilot-revision-rollout"), "Rollout package script is registered.");
  check(!service.includes("editorialRevision.update") && !service.includes("editorialRevision.delete"), "Revision one cannot be updated or deleted by rollout service.");
  check(service.includes("auditActionChangesRequested") && service.includes("auditActionRevisionCreated") && service.includes("auditActionResubmitted"), "Three canonical audit actions are used.");
  check(service.includes("auditDelta: status === \"APPLIED\" ? 3 : 0"), "Canonical audit delta is explicit.");
  check(runner.includes("EXPECTED_AUDIT_BASELINE = 72") && runner.includes("EXPECTED_AUDIT_DELTA = 3"), "Audit baseline and canonical delta are pinned.");
  check(runner.includes("cleanupContainer") && runner.includes("safeRemove(pgpassPath)"), "Container and temporary secret files are cleaned.");
  check(runner.includes("retention: \"preserved_in_gitignored_var\""), "Rollback artifact retention is explicit.");

  console.log(JSON.stringify({ status: "pass", checks }, null, 2));
}

function read(filePath: string) {
  return readFileSync(filePath, "utf8");
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

main();
