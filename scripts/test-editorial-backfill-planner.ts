import assert from "node:assert/strict";
import { planEditorialBackfillWithReader, renderEditorialBackfillPlanSummary, type EditorialBackfillPlannerReadClient } from "../lib/editorial/backfill-planner";

let checks = 0;

async function main() {
  const calls: string[] = [];
  const client: EditorialBackfillPlannerReadClient = {
    listCityServiceLandings: reader("cityServiceLanding", [
      { id: "landing-1", slug: "rize-tapu", isActive: true, indexMode: "INDEX", contentScore: 82, uniquenessScore: 71, editorialTargetLink: null },
      { id: "landing-2", slug: "thin", isActive: true, indexMode: "INDEX", contentScore: 20, uniquenessScore: 20, editorialTargetLink: null }
    ]),
    listServiceAreas: reader("serviceArea", [{ id: "service-1", slug: "tapu", isPublished: true, editorialTargetLink: { id: "linked-service" } }]),
    listArticles: reader("article", [{ id: "article-1", slug: "article", isPublished: false, authorId: null, editorialTargetLink: null }]),
    listFaqs: reader("fAQ", [{ id: "faq-1", question: "Soru?", isPublished: true, editorialTargetLink: null }]),
    listGlossaryTerms: reader("glossaryTerm", [{ id: "glossary-1", slug: "terim", isPublished: true, editorialTargetLink: null }]),
    listKnowledgeDocuments: reader("knowledgeDocument", [
      { id: "petition-1", slug: "petition", sourceType: "PETITION", sourceName: "Fixture", sourceUrl: null, isPublished: true, deletedAt: null, editorialTargetLink: null },
      { id: "note-1", slug: "note", sourceType: "NOTE", sourceName: null, sourceUrl: null, isPublished: false, deletedAt: null, editorialTargetLink: null }
    ])
  };

  const plan = await planEditorialBackfillWithReader(client, new Date("2026-07-17T10:00:00Z"));
  check(calls.every((call) => call.startsWith("list:")), "Planner only calls read methods.");
  check(plan.summary.totalLegacyRecords === 8, "Planner counts fixture records.");
  check(plan.rows.some((row) => row.decision === "LEGACY_PUBLIC_REAPPROVAL_REQUIRED"), "Legacy public rows require reapproval.");
  check(plan.rows.some((row) => row.decision === "SKIP_ALREADY_LINKED"), "Already linked rows are skipped.");
  check(plan.rows.some((row) => row.decision === "PRIVATE_INTERNAL_NOTE"), "Internal notes stay private.");
  check(plan.rows.some((row) => row.decision === "MANUAL_REVIEW_REQUIRED"), "Thin rows require manual review.");
  check(plan.rows.every((row) => !JSON.stringify(row).includes("Disposable legal body")), "Planner does not expose raw content.");
  check(renderEditorialBackfillPlanSummary(plan).includes("Editorial backfill dry-run plan"), "Human summary renders.");
  console.log(`Editorial backfill planner: PASS (${checks} checks).`);

  function reader<Row>(name: string, rows: Row[]) {
    return async () => {
      calls.push(`list:${name}`);
      return rows;
    };
  }
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown editorial backfill planner error.");
  process.exitCode = 1;
});
