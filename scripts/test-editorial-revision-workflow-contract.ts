import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

let checks = 0;

function main() {
  const service = read("lib/editorial/revision-workflow-service.ts");
  const types = read("lib/editorial/revision-workflow-types.ts");
  const errors = read("lib/editorial/revision-workflow-errors.ts");
  const validation = read("lib/validations/editorial-revision.ts");
  const actions = read("app/actions/editorial-revision-actions.ts");
  const helpers = read("lib/editorial/revision-action-helpers.ts");
  const detail = read("app/admin/icerik-onay-merkezi/[itemId]/page.tsx");
  const edit = read("app/admin/icerik-onay-merkezi/[itemId]/duzenle/page.tsx");
  const query = read("lib/editorial/review-center-query-service.ts");
  const queryTypes = read("lib/editorial/review-center-types.ts");
  const workflow = read("lib/editorial/workflow-contract.ts");
  const packageJson = read("package.json");

  check(service.includes("server-only"), "Revision workflow service is server-only.");
  check(types.includes("EDITORIAL_REVISION_MUTATIONS_ENABLED"), "Feature flag is centrally named.");
  check(service.includes("!== \"true\"") && service.includes("return false"), "Feature gate defaults to false.");
  check(service.includes("APP_ENV === \"staging\"") && service.includes("REMOTE_STAGING_MUTATION_BLOCKED"), "Remote staging mutation is blocked.");
  check(service.includes("NODE_ENV === \"production\"") && service.includes("PRODUCTION_MUTATION_BLOCKED"), "Production mutation is blocked.");
  check(service.includes("hasRemoteStagingSignal"), "Supabase/staging target signal is rejected.");
  check(helpers.includes("editorialRevisionMutationUiEnabled") && helpers.includes("APP_ENV === \"staging\""), "UI mutation gate is fail-closed for staging.");
  check(service.includes("canReadEditorialReviewCenter(role)") && service.includes("ACTOR_ROLE_NOT_ALLOWED"), "Server-side authorization is enforced.");
  check(service.includes("ACTOR_INACTIVE"), "Active actor is required.");
  check(actions.includes("requireEditorialMutationSession") && actions.includes("canUseEditorialMutation"), "Server action requires authenticated mutation session.");
  check(actions.includes("verifyOrigin") && actions.includes("!origin || !host"), "Origin is required and fail-closed.");
  check(actions.includes("verifyEditorialRevisionCsrfToken") && helpers.includes("timingSafeEqual"), "CSRF token is verified with timing-safe comparison.");
  check(validation.includes(".strict()"), "Unexpected input fields are rejected.");
  check(validation.includes("min(5).max(180)") && validation.includes("min(50).max(120000)"), "Revision input is bounded.");
  check(validation.includes("min(10).max(2000)") && validation.includes("min(10).max(1000)"), "Reason and change summary are bounded.");
  check(service.includes("validateIdempotencyKey") && service.includes("IDEMPOTENCY_KEY_REQUIRED"), "Idempotency key is required.");
  check(service.includes("findIdempotentReplay") && service.includes("IDEMPOTENCY_CONFLICT"), "Idempotency replay/conflict handling exists.");
  check(service.includes("expectedItemVersion") && service.includes("assertExpectedVersion"), "Optimistic item version is enforced.");
  check(service.includes("expectedCurrentRevisionNumber") && service.includes("assertExpectedRevision"), "Optimistic current revision is enforced.");
  check(service.includes("evaluateEditorialTransition") && workflow.includes("IN_REVIEW: [\"CHANGES_REQUESTED\""), "Changes request uses canonical workflow transition.");
  check(workflow.includes("CHANGES_REQUESTED: [\"AI_DRAFT\", \"IN_REVIEW\"") && service.includes("nextStatus = item.workflowStatus === \"CHANGES_REQUESTED\" ? \"IN_REVIEW\""), "Resubmit to review follows workflow contract.");
  check(service.includes("toPrismaEditorialRevisionSource(\"HUMAN\")"), "New revisions use the canonical HUMAN source.");
  check(service.includes("revisionNumber: nextRevisionNumber") && service.includes("current.revisionNumber + 1"), "Revision number is append-only and monotonic.");
  check(!/editorialRevision\.update/.test(service) && !/editorialRevision\.updateMany/.test(service), "Existing revisions are not updated.");
  check(service.includes("currentRevisionNumber: extra.currentRevisionNumber"), "Current revision pointer is updated transactionally.");
  check(service.includes("version: { increment: 1 }"), "Item version increments.");
  check(service.includes("contentScore: null") && service.includes("uniquenessScore: null"), "New human revision scores are pending/null.");
  check(service.includes("PENDING_REMEASUREMENT") && service.includes("previousScoresInvalidated"), "Score invalidation metadata is written.");
  check(!service.includes("contentScore: 100") && !service.includes("uniquenessScore: 100"), "Scores are not hardcoded to 100.");
  check(query.includes("legalApprovalPending: !checklist.legalApproval"), "High scores cannot replace legal approval.");
  check(!service.includes("editorialApproval.create") && !actions.includes("editorialApproval.create"), "No approval mutation is added.");
  check(!service.includes("editorialPublication.create") && !actions.includes("editorialPublication.create"), "No publication mutation is added.");
  check(!service.includes("publishEditorialRevision") && !actions.includes("publishEditorialRevision"), "Publication service is not called.");
  check(service.includes("$transaction") && service.includes("writeAudit"), "Audit is part of the mutation transaction.");
  check(service.includes("AUDIT_WRITE_FAILED"), "Audit failure is converted to a typed rollback error.");
  check(service.includes("reasonDigest") && !service.includes("reasonText"), "Changes request reason is not stored raw in audit metadata.");
  check(service.includes("idempotencyDigest: digest(idempotencyKey)") && !service.includes("idempotencyKey: input.idempotencyKey"), "Raw idempotency key is not stored in audit metadata.");
  check(!/console\.(log|error|warn)/.test(service + actions), "Mutation path does not log raw content or identifiers.");
  check(service.includes("assertSafeContent") && service.includes("<\\s*script\\b"), "Script/style/event-handler payloads are rejected.");
  check(edit.includes("dangerouslySetInnerHTML") === false && detail.includes("dangerouslySetInnerHTML") === false, "UI renders content without raw HTML execution.");
  check(detail.includes("requestEditorialChangesAction") && detail.includes("Duzeltme iste"), "Changes-request UI foundation exists.");
  check(edit.includes("createHumanEditorialRevisionAction") && edit.includes("Kaydet ve incelemeye gonder"), "Revision edit UI foundation exists.");
  check(detail.includes("Bu islem henuz gercek staging icin etkinlestirilmedi") && edit.includes("Gercek staging icin kapali"), "Feature-off UI state is explicit.");
  check(detail.includes("min-h-11") && edit.includes("min-h-11") && edit.includes("sticky bottom-0"), "Mobile touch target and sticky action contracts exist.");
  check(detail.includes("Approval, publication ve AI aksiyonlari bu fazda etkin degildir"), "Approval/publication/AI buttons remain disabled.");
  check(queryTypes.includes("version: number") && query.includes("version: row.version"), "Review center exposes safe item version.");
  check(existsSync("app/admin/icerik-onay-merkezi/[itemId]/duzenle/page.tsx"), "Canonical edit route exists.");
  check(!existsSync("app/api/editorial-revision/route.ts"), "No generic mutation API route was added.");
  check(!/export\s+async\s+function\s+(PUT|PATCH|DELETE)/.test(detail + edit + actions), "No generic PUT/PATCH/DELETE handler exists.");
  check(packageJson.includes("test:editorial:revision-workflow"), "Contract test script is registered.");
  check(packageJson.includes("test:editorial:revision-workflow:postgres"), "Disposable PostgreSQL test script is registered.");
  check(errors.includes("EDITORIAL_CONFLICT") && errors.includes("REVISION_CONFLICT"), "Typed concurrency errors exist.");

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
