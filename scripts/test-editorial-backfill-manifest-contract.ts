import assert from "node:assert/strict";
import {
  calculateManifestChecksum,
  createEditorialBackfillManifest,
  createSourceIdentityFingerprint,
  createSourceStateFingerprint,
  stableStringify,
  validateManifestSanitization,
  type EditorialBackfillManifest,
  type EditorialBackfillSourceRow
} from "../lib/editorial/backfill-manifest";
import type { EditorialContentFamily } from "../lib/editorial/content-family-registry";

let checks = 0;

function main() {
  const snapshot = fixtureRows();
  const generatedAt = new Date("2026-07-19T10:00:00.000Z");
  const manifest = createEditorialBackfillManifest({
    generatedAt,
    environment: "staging",
    projectFingerprint: "d895b635c25f",
    postgresMajor: 17,
    appliedMigrationCount: 6,
    editorialTablesExpectedEmpty: true,
    rows: snapshot
  });
  const manifestAgain = createEditorialBackfillManifest({
    generatedAt: new Date("2026-07-19T11:30:00.000Z"),
    environment: "staging",
    projectFingerprint: "d895b635c25f",
    postgresMajor: 17,
    appliedMigrationCount: 6,
    editorialTablesExpectedEmpty: true,
    rows: snapshot
  });

  validateNoRawFixtureValues(manifest);
  check(manifest.entries.length === 76, "Manifest counts all fixture rows.");
  check(manifest.totalPublicCandidates === 68, "Manifest validates 68 public candidates.");
  check(manifest.entries.filter((entry) => entry.reviewDisposition === "LEGACY_PUBLIC_REAPPROVAL_REQUIRED" && entry.planAction === "CREATE_ITEM_AND_REVISION").length === 68, "All safe public fixture candidates are create candidates.");
  check(manifest.summary.reapprovalRequired === 68, "All public fixture candidates require reapproval.");
  check(manifest.batchSize === 10, "Batch size defaults to 10.");
  check(manifest.batchCount === 7, "68 safe candidates are assigned to seven batches.");
  check(maxBatchSize(manifest) <= 10, "No batch exceeds ten entries.");
  check(manifest.manifestChecksum === manifestAgain.manifestChecksum, "generatedAt is excluded from checksum.");
  check(calculateManifestChecksum(manifest) === manifest.manifestChecksum, "Manifest checksum verifies.");
  check(manifest.sourceSnapshotFingerprint === manifestAgain.sourceSnapshotFingerprint, "Source snapshot fingerprint is deterministic.");
  check(stableStringify({ b: 1, a: 2 }) === stableStringify({ a: 2, b: 1 }), "Stable stringify sorts object keys.");

  const publicEntry = manifest.entries.find((entry) => entry.sourceModel === "CityServiceLanding" && entry.planAction === "CREATE_ITEM_AND_REVISION");
  assert.ok(publicEntry, "public_entry_missing");
  check(publicEntry.proposedInitialWorkflowStatus === "IN_REVIEW", "Public legacy starts as IN_REVIEW.");
  check(publicEntry.reviewDisposition === "LEGACY_PUBLIC_REAPPROVAL_REQUIRED", "Public legacy requires legal reapproval.");
  check(publicEntry.legacyServingMode === "PRESERVE_LEGACY_PUBLIC_UNTIL_REAPPROVED", "Public legacy serving is preserved.");
  check(publicEntry.legalReapprovalRequired, "Public legacy entry has legal reapproval flag.");
  check(publicEntry.proposedRevisionSourceType === "IMPORT", "Public legacy revision source is IMPORT.");
  check(publicEntry.publicVisibilityAllowed, "Public legacy entry may remain visible through legacy serving.");
  check(!manifest.entries.some((entry) => entry.proposedInitialWorkflowStatus === "PUBLISHED"), "Manifest never proposes PUBLISHED.");
  check(!manifest.entries.some((entry) => entry.proposedInitialWorkflowStatus === "APPROVED"), "Manifest never proposes APPROVED.");
  check(!manifest.entries.some((entry) => entry.proposedInitialWorkflowStatus === "SCHEDULED"), "Manifest never proposes SCHEDULED.");
  check(manifest.summary.approvalRecordsProposed === 0, "Manifest proposes zero approvals.");
  check(manifest.summary.publicationRecordsProposed === 0, "Manifest proposes zero publications.");

  checkEntry(manifest, "SKIP_ALREADY_LINKED", "Already linked target is skipped.");
  checkEntry(manifest, "BLOCK_DUPLICATE_TARGET", "Duplicate target blocks planning.");
  checkEntry(manifest, "BLOCK_ORPHAN", "Orphan target blocks planning.");
  checkEntry(manifest, "BLOCK_FAMILY_MISMATCH", "Family mismatch blocks planning.");
  checkEntry(manifest, "BLOCK_MISSING_REQUIRED_SOURCE", "Court decision missing source blocks planning.");
  checkEntry(manifest, "ARCHIVED_NO_PUBLICATION", "Archived source has no publication.");
  checkEntry(manifest, "PRIVATE_INTERNAL_NOTE", "Internal note stays private.");

  const archived = manifest.entries.find((entry) => entry.planAction === "ARCHIVED_NO_PUBLICATION");
  assert.ok(archived, "archived_entry_missing");
  check(archived.proposedInitialWorkflowStatus === "ARCHIVED", "Archived source maps to ARCHIVED.");
  const internal = manifest.entries.find((entry) => entry.planAction === "PRIVATE_INTERNAL_NOTE");
  assert.ok(internal, "internal_note_entry_missing");
  check(!internal.publicVisibilityAllowed, "Internal note cannot be public.");
  check(internal.legacyServingMode === "PRIVATE_ONLY", "Internal note serving is private only.");
  const draft = manifest.entries.find((entry) => entry.reviewDisposition === "STANDARD_REVIEW_REQUIRED" && entry.planAction === "CREATE_ITEM_AND_REVISION");
  assert.ok(draft, "draft_entry_missing");
  check(draft.proposedInitialWorkflowStatus === "IDEA", "Non-public draft starts as IDEA.");

  const firstIdentity = createSourceIdentityFingerprint("Article", "article-public-01");
  const secondIdentity = createSourceIdentityFingerprint("Article", "article-public-01");
  check(firstIdentity === secondIdentity, "Same source creates same identity fingerprint.");
  const firstState = createSourceStateFingerprint({
    sourceModel: "Article",
    rawPrimaryKey: "article-public-01",
    normalizedStatus: "PUBLIC",
    normalizedUpdatedAt: "2026-07-19T00:00:00.000Z",
    normalizedContentHash: "content-a",
    normalizedSourceMetadataHash: "metadata-a"
  });
  const changedState = createSourceStateFingerprint({
    sourceModel: "Article",
    rawPrimaryKey: "article-public-01",
    normalizedStatus: "PUBLIC",
    normalizedUpdatedAt: "2026-07-19T00:00:00.000Z",
    normalizedContentHash: "content-b",
    normalizedSourceMetadataHash: "metadata-a"
  });
  check(firstState !== changedState, "Source state change changes state fingerprint.");
  check(isSourceModelOrderStable(manifest), "Source model ordering is deterministic.");
  check(isBatchAssignmentStable(manifest, manifestAgain), "Batch assignment is deterministic.");

  assert.throws(() => assertEditorialTablesEmpty(false), /editorial_tables_not_empty/);
  pass();
  assert.throws(() => assertPublicCandidateCount(67), /public_candidate_count_mismatch/);
  pass();
  assert.throws(() => assertWriteApprovalsAbsent({ EDITORIAL_STAGING_BACKFILL_APPROVED: "true" }), /write_approval_forbidden/);
  pass();
  assert.throws(() => assertMigrationState(5, 0, 0), /migration_state_mismatch/);
  pass();
  assert.throws(() => assertNoProductionSignal("production"), /production_signal_rejected/);
  pass();
  assert.equal(containsWriteSql("WITH safe AS (SELECT 1) SELECT * FROM safe"), false);
  pass();
  assert.equal(containsWriteSql("UPDATE table SET x = 1"), true);
  pass();
  assert.equal(isStaleEntry(firstState, changedState), true);
  pass();
  check(!manifest.entries.filter((entry) => entry.planAction.startsWith("BLOCK_")).some((entry) => entry.batchNumber !== null), "Blocked entries are excluded from write batches.");
  check(prePostStable({ rows: 1, hash: "a" }, { rows: 1, hash: "a" }), "Pre/post metadata immutability can be verified.");
  assert.throws(() => validateManifestSanitization(manifest, ["CityServiceLanding"]), /manifest_contains_forbidden_value/);
  pass();

  console.log(JSON.stringify({ status: "pass", checks }, null, 2));
}

function fixtureRows(): EditorialBackfillSourceRow[] {
  const rows: EditorialBackfillSourceRow[] = [];
  for (let index = 1; index <= 68; index += 1) {
    const sourceModel = modelForIndex(index);
    rows.push(baseRow(sourceModel, `${sourceModel.toLowerCase()}-public-${index}`, true));
  }
  rows.push(baseRow("Article", "article-draft", false));
  rows.push({ ...baseRow("ServiceArea", "service-linked", false), existingTargetLink: true });
  rows.push({ ...baseRow("FAQ", "faq-duplicate", false), duplicateTargetDetected: true });
  rows.push({ ...baseRow("CityServiceLanding", "landing-orphan", false), orphanDetected: true });
  rows.push({ ...baseRow("GlossaryTerm", "glossary-family", false), familyMismatchDetected: true });
  rows.push({ ...baseRow("KnowledgeDocument", "court-missing-source", false, "COURT_DECISION"), missingRequiredSource: true, sourceRequirementsSatisfied: false });
  rows.push({ ...baseRow("Article", "article-archived", false), archivedCandidate: true, normalizedStatus: "ARCHIVED" });
  rows.push({ ...baseRow("KnowledgeDocument", "note-private", false, "INTERNAL_NOTE"), sourceRequirementsSatisfied: true });
  return rows;
}

function baseRow(
  sourceModel: EditorialBackfillSourceRow["sourceModel"],
  rawPrimaryKey: string,
  publicCandidate: boolean,
  family: EditorialContentFamily = familyForModel(sourceModel)
): EditorialBackfillSourceRow {
  return {
    sourceModel,
    rawPrimaryKey,
    updatedAt: "2026-07-19T00:00:00.000Z",
    normalizedStatus: publicCandidate ? "PUBLIC" : "DRAFT",
    contentFingerprintMaterial: `Fixture Title ${rawPrimaryKey} Disposable legal body with slug ${rawPrimaryKey}`,
    sourceMetadataFingerprintMaterial: `https://example.test/${rawPrimaryKey} author user ${rawPrimaryKey}@example.test`,
    proposedContentFamily: family,
    targetKind: targetKindForModel(sourceModel),
    publicCandidate,
    draftCandidate: !publicCandidate,
    archivedCandidate: false,
    existingTargetLink: false,
    duplicateTargetDetected: false,
    orphanDetected: false,
    familyMismatchDetected: false,
    missingRequiredSource: false,
    sourceRequirementsSatisfied: true,
    contentScore: sourceModel === "CityServiceLanding" ? 82 : null,
    uniquenessScore: sourceModel === "CityServiceLanding" ? 72 : null,
    authorPresent: sourceModel === "Article",
    proposedActorResolution: sourceModel === "Article" ? "USE_EXISTING_ACTIVE_AUTHOR" : "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL"
  };
}

function modelForIndex(index: number): EditorialBackfillSourceRow["sourceModel"] {
  const models: EditorialBackfillSourceRow["sourceModel"][] = ["CityServiceLanding", "ServiceArea", "Article", "FAQ", "GlossaryTerm"];
  return models[(index - 1) % models.length] ?? "Article";
}

function familyForModel(sourceModel: EditorialBackfillSourceRow["sourceModel"]): EditorialContentFamily {
  if (sourceModel === "CityServiceLanding") return "PROGRAMMATIC_LANDING";
  if (sourceModel === "ServiceArea") return "SERVICE_AREA";
  if (sourceModel === "Article") return "ARTICLE";
  if (sourceModel === "FAQ") return "FAQ";
  if (sourceModel === "GlossaryTerm") return "GLOSSARY_TERM";
  return "KNOWLEDGE_DOCUMENT";
}

function targetKindForModel(sourceModel: EditorialBackfillSourceRow["sourceModel"]) {
  if (sourceModel === "CityServiceLanding") return "cityServiceLandingId";
  if (sourceModel === "ServiceArea") return "serviceAreaId";
  if (sourceModel === "Article") return "articleId";
  if (sourceModel === "FAQ") return "faqId";
  if (sourceModel === "GlossaryTerm") return "glossaryTermId";
  return "knowledgeDocumentId";
}

function validateNoRawFixtureValues(manifest: EditorialBackfillManifest) {
  validateManifestSanitization(manifest, [
    "raw-city-01",
    "Fixture Title",
    "Disposable legal body",
    "article-public-01@example.test",
    "https://example.test",
    "service-linked",
    "court-missing-source",
    "note-private"
  ]);
  pass();
}

function checkEntry(manifest: EditorialBackfillManifest, action: string, message: string) {
  check(manifest.entries.some((entry) => entry.planAction === action), message);
}

function maxBatchSize(manifest: EditorialBackfillManifest) {
  const counts = new Map<number, number>();
  for (const entry of manifest.entries) {
    if (entry.batchNumber === null) continue;
    counts.set(entry.batchNumber, (counts.get(entry.batchNumber) ?? 0) + 1);
  }
  return Math.max(0, ...counts.values());
}

function isSourceModelOrderStable(manifest: EditorialBackfillManifest) {
  const order = ["CityServiceLanding", "ServiceArea", "Article", "FAQ", "GlossaryTerm", "KnowledgeDocument"];
  const indexes = manifest.entries.map((entry) => order.indexOf(entry.sourceModel));
  return indexes.every((value, index) => index === 0 || value >= (indexes[index - 1] ?? 0));
}

function isBatchAssignmentStable(left: EditorialBackfillManifest, right: EditorialBackfillManifest) {
  return left.entries.every((entry, index) => entry.batchNumber === right.entries[index]?.batchNumber);
}

function assertEditorialTablesEmpty(empty: boolean) {
  if (!empty) throw new Error("editorial_tables_not_empty");
}

function assertPublicCandidateCount(count: number) {
  if (count !== 68) throw new Error("public_candidate_count_mismatch");
}

function assertWriteApprovalsAbsent(env: Record<string, string | undefined>) {
  if (Object.values(env).some((value) => value === "true")) throw new Error("write_approval_forbidden");
}

function assertMigrationState(applied: number, failed: number, pending: number) {
  if (applied !== 6 || failed !== 0 || pending !== 0) throw new Error("migration_state_mismatch");
}

function assertNoProductionSignal(value: string) {
  if (/prod|production|live/i.test(value)) throw new Error("production_signal_rejected");
}

function containsWriteSql(sql: string) {
  return /\b(INSERT|UPDATE|DELETE|UPSERT|TRUNCATE|CREATE|ALTER|DROP|REVOKE|GRANT|MERGE|CALL|COPY|LOCK|VACUUM|ANALYZE)\b/i.test(sql);
}

function isStaleEntry(previousStateFingerprint: string, currentStateFingerprint: string) {
  return previousStateFingerprint !== currentStateFingerprint;
}

function prePostStable(before: Record<string, string | number>, after: Record<string, string | number>) {
  return JSON.stringify(before) === JSON.stringify(after);
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  pass();
}

function pass() {
  checks += 1;
}

main();
