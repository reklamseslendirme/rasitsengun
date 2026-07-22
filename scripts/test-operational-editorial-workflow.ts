import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { evaluatePublicationGate } from "@/lib/editorial/publication-gate";

const db = new PrismaClient();
const batchId = "phase-7a-2a-first-10-operational-drafts";

async function main() {
  const service = read("lib/editorial/revision-workflow-service.ts");
  const actions = read("app/actions/editorial-revision-actions.ts");
  const detailPage = read("app/admin/icerik-onay-merkezi/[itemId]/page.tsx");
  const sitemap = read("lib/seo/sitemap-index.ts");
  assert.ok(service.includes('return role === "LAWYER";'), "lawyer_only_review_contract");
  assert.ok(service.includes('role === "SUPER_ADMIN" || role === "ADMIN"'), "admin_publish_contract");
  assert.ok(actions.includes("reviewEditorialRevisionAction"), "review_action_bound");
  assert.ok(actions.includes("publishEditorialRevisionAction"), "publish_action_bound");
  assert.ok(detailPage.includes('session.role === "LAWYER"'), "lawyer_ui_gate");
  assert.ok(detailPage.includes('session.role === "SUPER_ADMIN" || session.role === "ADMIN"'), "admin_publish_ui_gate");
  assert.ok(sitemap.includes('workflowStatus: "PUBLISHED"'), "sitemap_published_only_contract");
  assert.ok(sitemap.includes("currentRevisionNumber === publication.editorialRevision.revisionNumber"), "sitemap_current_revision_contract");

  const baseGateInput = {
    workflowStatus: "IN_REVIEW",
    legalApprovalPresent: false,
    approvedByUserIdPresent: false,
    approvedAtPresent: false,
    currentRevisionMatchesApprovedRevision: false,
    contentScore: 95,
    uniquenessScore: 95,
    sourceRequirementsSatisfied: true,
    legalRiskFlagsResolved: true,
    riskFlags: [],
    technicalSeoPassed: true,
    canonicalValid: true,
    schemaValid: true,
    slugValid: true,
    internalLinksValid: true,
    noindexRequested: false,
    scheduledAt: null,
    currentTime: new Date(),
    contentFamily: "ARTICLE",
    publicVisibilityAllowed: true
  } as const;
  const unauthorizedGate = evaluatePublicationGate(baseGateInput);
  assert.equal(unauthorizedGate.allowed, false, "in_review_publish_blocked");
  assert.ok(unauthorizedGate.blockingReasons.includes("STATUS_NOT_APPROVED"), "status_gate_reason");
  assert.ok(unauthorizedGate.blockingReasons.includes("LEGAL_APPROVAL_MISSING"), "approval_gate_reason");

  const approvedOutdatedGate = evaluatePublicationGate({
    ...baseGateInput,
    workflowStatus: "APPROVED",
    legalApprovalPresent: true,
    approvedByUserIdPresent: true,
    approvedAtPresent: true,
    currentRevisionMatchesApprovedRevision: false
  });
  assert.equal(approvedOutdatedGate.allowed, false, "outdated_revision_publish_blocked");
  assert.ok(approvedOutdatedGate.blockingReasons.includes("APPROVED_REVISION_OUTDATED"), "current_revision_gate");

  const batchSlugs = await batchDraftSlugs();
  assert.equal(batchSlugs.length, 10, "batch_slug_count");
  const publicationRows = await db.editorialPublication.findMany({
    select: { editorialRevision: { select: { structuredMetadata: true } } },
    take: 200
  });
  const publicationMatches = publicationRows.filter((row) => hasBatchMetadata(row.editorialRevision.structuredMetadata)).length;
  assert.equal(publicationMatches, 0, "draft_publication_exclusion");

  const inReviewRows = await db.editorialItem.findMany({
    where: { workflowStatus: "IN_REVIEW" },
    select: { revisions: { select: { structuredMetadata: true }, take: 1, orderBy: { revisionNumber: "desc" } } },
    take: 200
  });
  const listCount = inReviewRows.filter((row) => row.revisions.some((revision) => hasBatchMetadata(revision.structuredMetadata))).length;
  assert.equal(listCount, 10, "panel_list_has_batch_items");
  const firstBatchItem = await firstBatchItemId();
  assert.ok(firstBatchItem, "batch_item_exists");
  const detail = await db.editorialItem.findUnique({
    where: { id: firstBatchItem },
    select: { workflowStatus: true, revisions: { take: 1, orderBy: { revisionNumber: "desc" }, select: { contentScore: true, uniquenessScore: true, structuredMetadata: true } } }
  });
  assert.equal(detail?.workflowStatus, "IN_REVIEW", "panel_detail_in_review");
  assert.equal(detail?.revisions[0]?.contentScore, null, "content_score_pending");
  assert.equal(detail?.revisions[0]?.uniquenessScore, null, "uniqueness_score_pending");
  const metadata = detail?.revisions[0]?.structuredMetadata;
  assert.ok(metadata && typeof metadata === "object" && !Array.isArray(metadata) && Array.isArray((metadata as Record<string, unknown>).lawyerReviewChecklist), "lawyer_review_fields_visible");

  console.log(JSON.stringify({ ok: true, batchDrafts: batchSlugs.length, panelListItems: listCount, detailItem: firstBatchItem }, null, 2));
}

function read(path: string) {
  return readFileSync(path, "utf8");
}

function hasBatchMetadata(metadata: unknown) {
  return Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) && (metadata as Record<string, unknown>).batchId === batchId);
}

async function batchDraftSlugs() {
  const rows = await db.auditLog.findMany({
    where: { action: "editorial.first_draft_batch.created" },
    select: { metadata: true },
    take: 100,
    orderBy: { createdAt: "desc" }
  });
  return rows
    .map((row) => row.metadata)
    .filter((metadata) => Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) && (metadata as Record<string, unknown>).batchId === batchId))
    .map((metadata) => String((metadata as Record<string, unknown>).slug));
}

async function firstBatchItemId() {
  const row = await db.auditLog.findFirst({
    where: { action: "editorial.first_draft_batch.created" },
    select: { entityId: true },
    orderBy: { createdAt: "desc" }
  });
  return row?.entityId ?? "";
}

main().finally(async () => db.$disconnect());
