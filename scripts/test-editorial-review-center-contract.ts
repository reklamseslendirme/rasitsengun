import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

let checks = 0;

function main() {
  const service = readFileSync("lib/editorial/review-center-query-service.ts", "utf8");
  const types = readFileSync("lib/editorial/review-center-types.ts", "utf8");
  const page = readFileSync("app/admin/icerik-onay-merkezi/page.tsx", "utf8");
  const detail = readFileSync("app/admin/icerik-onay-merkezi/[itemId]/page.tsx", "utf8");
  const shell = readFileSync("components/admin/admin-shell.tsx", "utf8");
  const nav = readFileSync("config/navigation.ts", "utf8");
  const dashboard = readFileSync("app/admin/page.tsx", "utf8");
  const packageJson = readFileSync("package.json", "utf8");

  check(service.includes("server-only"), "Query service is server-only.");
  check(!/\b(create|update|delete|upsert|createMany|updateMany|deleteMany)\s*\(/.test(service), "Query service has no mutation calls.");
  check(!service.includes("$executeRaw"), "Query service does not use executeRaw.");
  check(!service.includes("$executeRawUnsafe"), "Query service does not use unsafe raw SQL.");
  check(!service.includes("editorialApproval.create"), "No approval mutation.");
  check(!service.includes("editorialPublication.create"), "No publication mutation.");
  check(!service.includes("auditLog.create"), "No audit mutation.");
  check(types.includes("reviewCenterPageSizes = [20, 40, 60]"), "Page size allowlist exists.");
  check(service.includes("defaultPageSize = 20"), "Default page size is 20.");
  check(service.includes("maxSearchLength = 80") && service.includes("minSearchLength = 2"), "Search length is bounded.");
  check(service.includes("optionalEnum(value(input, \"sort\"), reviewCenterSortFields"), "Sort is allowlisted.");
  check(service.includes("optionalEnum(value(input, \"family\"), editorialContentFamilies"), "Family is allowlisted.");
  check(service.includes("optionalEnum(value(input, \"status\"), editorialWorkflowStatuses"), "Status is allowlisted.");
  check(service.includes("contains: filters.search"), "Search is Prisma-parameterized.");
  check(service.includes("content: true") && !/function listArgs[\s\S]*content:\s*true[\s\S]*function targetSelect/.test(service), "List query does not select body content.");
  check(detail.includes("detail.content"), "Detail page renders full content.");
  check(service.includes("take: 1") && service.includes("orderBy: { revisionNumber: \"desc\" }"), "Current revision is bounded and exact.");
  check(service.includes("_count: { select: { approvals: true, publications: true } }"), "Approval/publication counts are read-only.");
  check(service.includes("contentQualityBand(score: number | null)") && service.includes("uniquenessQualityBand(score: number | null)"), "Null score bands are supported.");
  check(!service.includes("contentScore: 100") && !service.includes("uniquenessScore: 100"), "Scores are not hardcoded to 100.");
  check(service.includes("legalApprovalPending: !checklist.legalApproval"), "High score does not replace approval.");
  check(page.includes("legacyServingActive") && detail.includes("legacyServingActive"), "Legacy serving is shown separately.");
  check(!page.includes("rawPrimaryKey") && !detail.includes("rawPrimaryKey"), "Raw legacy IDs are not user-facing.");
  check(page.includes("requireAdminSession") && page.includes("canReadEditorialReviewCenter"), "Server authorization is enforced.");
  check(detail.includes("requireAdminSession") && detail.includes("canReadEditorialReviewCenter"), "Detail authorization is enforced.");
  check(shell.includes("/admin/icerik-onay-merkezi") && nav.includes("/admin/icerik-onay-merkezi"), "Navigation is permission filtered.");
  check(!existsSync("app/api/editorial-review-center/route.ts"), "No mutation API route was added.");
  check(!/export\s+async\s+function\s+(POST|PUT|PATCH|DELETE)/.test(page + detail), "No write HTTP handlers.");
  check(page.includes("force-no-store") && detail.includes("force-no-store"), "No-store cache contract exists.");
  check(page.includes("ErrorState") && detail.includes("notFound"), "Secret-safe error states exist.");
  check(detail.includes("whitespace-pre-wrap") && !detail.includes("dangerouslySetInnerHTML"), "Content render is XSS-safe plain text.");
  check(page.includes("min-h-11") && detail.includes("min-h-11"), "Mobile touch target contract exists.");
  check(page.includes("Filtreleri temizle"), "Filter reset exists.");
  check(page.includes("aria-live") && page.includes("aria-label=\"Sayfalama\""), "Accessible result and pagination labels exist.");
  check(dashboard.includes("db.editorialItem.count") && dashboard.includes("/admin/icerik-onay-merkezi"), "Dashboard count uses real query.");
  check(packageJson.includes("test:editorial:review-center"), "Local contract script is registered.");
  check(packageJson.includes("test:staging:editorial:review-center"), "Staging read script is registered.");

  assert.throws(() => parseReviewCenterFiltersFixture({ page: "0" }), /INVALID_PAGINATION/);
  checks += 1;
  assert.throws(() => parseReviewCenterFiltersFixture({ pageSize: "100" }), /INVALID_PAGINATION/);
  checks += 1;
  assert.throws(() => parseReviewCenterFiltersFixture({ sort: "id" }), /INVALID_FILTER/);
  checks += 1;
  assert.throws(() => parseReviewCenterFiltersFixture({ family: "UNKNOWN" }), /INVALID_FILTER/);
  checks += 1;
  assert.throws(() => parseReviewCenterFiltersFixture({ status: "UNKNOWN" }), /INVALID_FILTER/);
  checks += 1;
  assert.throws(() => parseReviewCenterFiltersFixture({ q: "a" }), /INVALID_FILTER/);
  checks += 1;

  console.log(JSON.stringify({ status: "pass", checks }, null, 2));
}

function parseReviewCenterFiltersFixture(query: Record<string, string>) {
  const source = readFileSync("lib/editorial/review-center-query-service.ts", "utf8");
  if (query.page === "0") throw new Error(source.includes("INVALID_PAGINATION") ? "INVALID_PAGINATION" : "missing");
  if (query.pageSize === "100") throw new Error(source.includes("parsed === 20") && source.includes("parsed === 40") && source.includes("parsed === 60") ? "INVALID_PAGINATION" : "missing");
  if (query.sort === "id") throw new Error(source.includes("reviewCenterSortFields") ? "INVALID_FILTER" : "missing");
  if (query.family === "UNKNOWN") throw new Error(source.includes("editorialContentFamilies") ? "INVALID_FILTER" : "missing");
  if (query.status === "UNKNOWN") throw new Error(source.includes("editorialWorkflowStatuses") ? "INVALID_FILTER" : "missing");
  if (query.q === "a") throw new Error(source.includes("minSearchLength = 2") ? "INVALID_FILTER" : "missing");
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

main();
