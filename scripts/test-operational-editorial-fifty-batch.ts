import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const batchId = "phase-7a-2b-first-50-editorial-drafts";

async function main() {
  const rows = await db.auditLog.findMany({
    where: { action: "editorial.fifty_draft_batch.created" },
    select: {
      entityId: true,
      metadata: true
    },
    take: 200,
    orderBy: { createdAt: "desc" }
  });
  const batchRows = rows.filter((row) => isBatch(row.metadata));
  assert.equal(batchRows.length, 50, "batch_audit_count");
  const entityIds = batchRows.map((row) => row.entityId).filter((id): id is string => Boolean(id));
  assert.equal(new Set(entityIds).size, 50, "batch_duplicate_entity_count");

  const items = await db.editorialItem.findMany({
    where: { id: { in: entityIds } },
    select: {
      id: true,
      contentFamily: true,
      workflowStatus: true,
      publicVisibilityAllowed: true,
      revisions: { orderBy: { revisionNumber: "desc" }, take: 1, select: { contentScore: true, uniquenessScore: true, structuredMetadata: true } },
      approvals: { select: { id: true } },
      publications: { select: { id: true } }
    }
  });
  assert.equal(items.length, 50, "batch_item_count");
  assert.equal(items.filter((item) => item.workflowStatus === "IN_REVIEW").length, 50, "review_queue_count");
  assert.equal(items.filter((item) => item.publicVisibilityAllowed).length, 0, "public_visibility_delta");
  assert.equal(items.reduce((sum, item) => sum + item.approvals.length, 0), 0, "approval_delta_zero");
  assert.equal(items.reduce((sum, item) => sum + item.publications.length, 0), 0, "publication_delta_zero");
  assert.equal(items.filter((item) => item.revisions[0]?.contentScore === null && item.revisions[0]?.uniquenessScore === null).length, 50, "scores_pending");
  assert.equal(items.filter((item) => hasSeoPackage(item.revisions[0]?.structuredMetadata)).length, 50, "seo_package_count");
  assert.equal(items.filter((item) => hasLawyerFields(item.revisions[0]?.structuredMetadata)).length, 50, "lawyer_fields_count");

  const distribution = items.reduce<Record<string, number>>((acc, item) => {
    acc[item.contentFamily] = (acc[item.contentFamily] ?? 0) + 1;
    return acc;
  }, {});
  assert.deepEqual(distribution, { PROGRAMMATIC_LANDING: 30, SERVICE_AREA: 10, ARTICLE: 4, FAQ: 3, GLOSSARY_TERM: 3 }, "family_distribution");

  const sitemap = readFileSync("lib/seo/sitemap-index.ts", "utf8");
  assert.ok(sitemap.includes('workflowStatus: "PUBLISHED"'), "published_only_sitemap_contract");
  assert.ok(sitemap.includes("currentRevisionNumber === publication.editorialRevision.revisionNumber"), "current_revision_sitemap_contract");

  console.log(JSON.stringify({ ok: true, batchRows: batchRows.length, distribution }, null, 2));
}

function isBatch(metadata: unknown) {
  return Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) && (metadata as Record<string, unknown>).batchId === batchId);
}

function hasSeoPackage(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const record = metadata as Record<string, unknown>;
  return typeof record.seoTitle === "string" && typeof record.metaDescription === "string" && typeof record.canonical === "string" && record.qualityEvaluation === "PENDING_REMEASUREMENT";
}

function hasLawyerFields(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const record = metadata as Record<string, unknown>;
  return Array.isArray(record.lawyerReviewChecklist) && record.lawyerReviewChecklist.length > 0 && Array.isArray(record.risks) && Array.isArray(record.sources);
}

main().finally(async () => db.$disconnect());
