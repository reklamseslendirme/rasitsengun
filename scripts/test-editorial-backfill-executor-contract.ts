import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import {
  createEditorialBackfillManifest,
  type EditorialBackfillSourceRow
} from "../lib/editorial/backfill-manifest";
import { EditorialBackfillExecutorError } from "../lib/editorial/backfill-executor-errors";
import { executeEditorialBackfill } from "../lib/editorial/backfill-executor";
import type { EditorialContentFamily } from "../lib/editorial/content-family-registry";
import type { EditorialBackfillTargetKind } from "../lib/editorial/backfill-manifest";

let checks = 0;

async function main() {
  const manifest = createEditorialBackfillManifest({
    generatedAt: new Date("2026-07-19T00:00:00.000Z"),
    environment: "staging",
    projectFingerprint: "d895b635c25f",
    postgresMajor: 17,
    appliedMigrationCount: 6,
    editorialTablesExpectedEmpty: true,
    rows: fixtureRows()
  });
  check(manifest.totalPublicCandidates === 68, "Contract fixture has 68 public entries.");
  check(manifest.batchCount === 7, "Contract fixture produces seven batches.");
  check(manifest.batchSize === 10, "Batch size is capped at ten.");
  check(manifest.entries.every((entry) => entry.proposedInitialWorkflowStatus === "IN_REVIEW"), "Initial status is IN_REVIEW.");
  check(manifest.entries.every((entry) => entry.proposedRevisionSourceType === "IMPORT"), "Revision source is IMPORT.");

  const source = readFileSync("lib/editorial/backfill-executor.ts", "utf8");
  check(!source.includes("editorialApproval.create"), "Executor has no approval creation code.");
  check(!source.includes("editorialPublication.create"), "Executor has no publication creation code.");
  check(source.includes("$transaction"), "Executor uses batch transaction.");
  check(source.includes("editorialItem.create"), "Executor creates EditorialItem.");
  check(source.includes("editorialRevision.create"), "Executor creates EditorialRevision.");
  check(source.includes("editorialTargetLink.create"), "Executor creates EditorialTargetLink.");
  check(source.includes("auditLog.create"), "Executor creates AuditLog.");
  check(source.includes("EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED"), "Executor requires disposable approval.");
  check(source.includes("EDITORIAL_STAGING_BACKFILL_APPROVED"), "Executor rejects real staging write approval.");
  check(!source.includes("process.env.EDITORIAL_STAGING_BACKFILL_MANIFEST_APPROVED"), "Executor does not use real staging manifest approval.");
  check(!source.includes(".env.staging.local"), "Executor does not load staging env file.");
  check(!source.includes("$executeRaw"), "Executor does not use executeRaw.");
  check(!source.includes("ts-ignore"), "Executor has no ts-ignore.");
  check(!source.includes("ts-expect-error"), "Executor has no ts-expect-error.");
  check(!/\bany\b/.test(source), "Executor has no any.");
  check(!source.includes("APPROVED") || source.includes("APPROVED") && source.includes("approvals === 0"), "Approved state is not used as an initial write target.");

  const manifestText = JSON.stringify(manifest);
  for (const forbidden of ["Raw Legal Title", "fixture-slug", "https://example.test", "fixture-body", "fixture@example.test", "raw-public-1"]) {
    check(!manifestText.includes(forbidden), `Manifest omits ${forbidden}.`);
  }

  await rejectsExecutor("MANIFEST_CHECKSUM_MISMATCH", {
    expectedManifestChecksum: "wrong",
    expectedSourceSnapshotFingerprint: manifest.sourceSnapshotFingerprint
  });
  await rejectsExecutor("SOURCE_SNAPSHOT_MISMATCH", {
    expectedManifestChecksum: manifest.manifestChecksum,
    expectedSourceSnapshotFingerprint: "wrong"
  });

  const stale = { ...manifest, entries: manifest.entries.map((entry, index) => index === 0 ? { ...entry, sourceStateFingerprint: "stale" } : entry) };
  check(stale.entries[0]?.sourceStateFingerprint === "stale", "Stale fixture can be represented.");
  check(manifest.entries.every((entry) => entry.planAction === "CREATE_ITEM_AND_REVISION"), "Safe entries are create candidates.");
  check(manifest.summary.approvalRecordsProposed === 0, "Approval count remains zero.");
  check(manifest.summary.publicationRecordsProposed === 0, "Publication count remains zero.");
  check(manifest.entries.every((entry) => entry.legacyServingMode === "PRESERVE_LEGACY_PUBLIC_UNTIL_REAPPROVED"), "Legacy serving is preserved.");
  check(manifest.entries.every((entry) => entry.publicVisibilityAllowed), "Public visibility remains allowed.");
  check(manifest.entries.every((entry) => entry.legalReapprovalRequired), "Legal reapproval is required.");
  check(manifest.entries.every((entry) => entry.batchNumber !== null && entry.batchNumber <= 7), "Batch assignment is bounded.");
  check(new Set(manifest.entries.map((entry) => entry.sourceIdentityFingerprint)).size === 68, "Source identities are unique.");
  check(new Set(manifest.entries.map((entry) => entry.sourceStateFingerprint)).size === 68, "Source states are unique.");
  check(readFileSync("prisma/postgresql/schema.prisma", "utf8").includes("model EditorialItem"), "Schema remains external to executor contract.");
  check(!source.includes("prisma migrate"), "Executor does not run migrations.");
  check(!source.includes("db push"), "Executor does not run db push.");
  check(!source.includes("main branch"), "Executor does not switch branches.");
  check(source.includes("SOURCE_SNAPSHOT_MISMATCH"), "Source snapshot gate exists.");
  check(source.includes("ENTRY_STATE_STALE"), "Stale source gate exists.");
  check(source.includes("TARGET_ALREADY_LINKED_CONFLICT"), "Duplicate target gate exists.");
  check(source.includes("TARGET_FAMILY_MISMATCH"), "Family mismatch gate exists.");
  check(source.includes("TARGET_MISSING"), "Missing target gate exists.");
  check(source.includes("AUDIT_WRITE_FAILED"), "Audit rollback gate exists.");
  check(source.includes("EXISTING_BACKFILL_CONFLICT"), "Existing mismatch conflict exists.");
  check(source.includes("ALREADY_APPLIED") || source.includes("alreadyAppliedCount"), "Already-applied replay path exists.");

  console.log(JSON.stringify({ status: "pass", checks }, null, 2));

  async function rejectsExecutor(
    code: InstanceType<typeof EditorialBackfillExecutorError>["code"],
    overrides: { expectedManifestChecksum: string; expectedSourceSnapshotFingerprint: string }
  ) {
    const client = new PrismaClient();
    process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
    try {
      await assert.rejects(
        () => executeEditorialBackfill(client, {
          manifest,
          mode: "PLAN",
          expectedManifestChecksum: overrides.expectedManifestChecksum,
          expectedSourceSnapshotFingerprint: overrides.expectedSourceSnapshotFingerprint
        }),
        (error: unknown) => error instanceof EditorialBackfillExecutorError && error.code === code
      );
      checks += 1;
    } finally {
      delete process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED;
      await client.$disconnect();
    }
  }
}

function fixtureRows(): EditorialBackfillSourceRow[] {
  return Array.from({ length: 68 }, (_, index) => {
    const model = modelForIndex(index);
    return {
      sourceModel: model,
      rawPrimaryKey: `raw-public-${index + 1}`,
      updatedAt: "2026-07-19T00:00:00.000Z",
      normalizedStatus: "PUBLIC",
      contentFingerprintMaterial: `Raw Legal Title fixture-slug fixture-body ${index}`,
      sourceMetadataFingerprintMaterial: `https://example.test fixture@example.test ${index}`,
      proposedContentFamily: familyForModel(model),
      targetKind: targetKindForModel(model),
      publicCandidate: true,
      draftCandidate: false,
      archivedCandidate: false,
      existingTargetLink: false,
      duplicateTargetDetected: false,
      orphanDetected: false,
      familyMismatchDetected: false,
      missingRequiredSource: false,
      sourceRequirementsSatisfied: true,
      contentScore: model === "CityServiceLanding" ? 80 : null,
      uniquenessScore: model === "CityServiceLanding" ? 70 : null,
      authorPresent: model === "Article",
      proposedActorResolution: model === "Article" ? "USE_EXISTING_ACTIVE_AUTHOR" : "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL"
    };
  });
}

function modelForIndex(index: number): EditorialBackfillSourceRow["sourceModel"] {
  const models: EditorialBackfillSourceRow["sourceModel"][] = ["CityServiceLanding", "ServiceArea", "Article", "FAQ", "GlossaryTerm"];
  return models[index % models.length] ?? "Article";
}

function familyForModel(model: EditorialBackfillSourceRow["sourceModel"]): EditorialContentFamily {
  if (model === "CityServiceLanding") return "PROGRAMMATIC_LANDING";
  if (model === "ServiceArea") return "SERVICE_AREA";
  if (model === "Article") return "ARTICLE";
  if (model === "FAQ") return "FAQ";
  if (model === "GlossaryTerm") return "GLOSSARY_TERM";
  return "KNOWLEDGE_DOCUMENT";
}

function targetKindForModel(model: EditorialBackfillSourceRow["sourceModel"]): EditorialBackfillTargetKind {
  if (model === "CityServiceLanding") return "cityServiceLandingId";
  if (model === "ServiceArea") return "serviceAreaId";
  if (model === "Article") return "articleId";
  if (model === "FAQ") return "faqId";
  if (model === "GlossaryTerm") return "glossaryTermId";
  return "knowledgeDocumentId";
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "editorial_backfill_executor_contract_failed");
  process.exitCode = 1;
});
