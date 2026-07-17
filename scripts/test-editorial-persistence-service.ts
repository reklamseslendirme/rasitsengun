import assert from "node:assert/strict";
import { createEditorialPersistenceService } from "../lib/editorial/persistence-service";
import { editorialPersistenceErrorCodes, EditorialPersistenceError } from "../lib/editorial/persistence-errors";
import { editorialBackfillPlanDecisions } from "../lib/editorial/backfill-planner";

let checks = 0;

const service = createEditorialPersistenceService();
const serviceKeys = Object.keys(service).sort();

check(serviceKeys.includes("createEditorialItemWithInitialRevision"), "Create service is exported.");
check(serviceKeys.includes("appendEditorialRevision"), "Append service is exported.");
check(serviceKeys.includes("approveEditorialRevision"), "Approval service is exported.");
check(serviceKeys.includes("publishEditorialRevision"), "Publish service is exported.");
check(serviceKeys.includes("findDueScheduledPublications"), "Due query is exported.");
check(!serviceKeys.some((key) => /^update.*Revision|delete.*Revision|replace.*Revision/i.test(key)), "Revision mutation surface is append-only.");

for (const code of [
  "EDITORIAL_ITEM_NOT_FOUND",
  "TARGET_NOT_FOUND",
  "TARGET_ALREADY_LINKED",
  "TARGET_FAMILY_MISMATCH",
  "INVALID_WORKFLOW_TRANSITION",
  "REVISION_NOT_FOUND",
  "REVISION_ITEM_MISMATCH",
  "REVISION_CONFLICT",
  "OPTIMISTIC_CONCURRENCY_CONFLICT",
  "APPROVAL_NOT_ALLOWED",
  "APPROVAL_ACTOR_NOT_ALLOWED",
  "APPROVAL_REVISION_OUTDATED",
  "PUBLICATION_NOT_ALLOWED",
  "PUBLICATION_GATE_BLOCKED",
  "SCHEDULE_DATE_INVALID",
  "ACTOR_NOT_FOUND",
  "ACTOR_INACTIVE",
  "ACTOR_ROLE_NOT_ALLOWED",
  "AUDIT_WRITE_FAILED",
  "TRANSACTION_FAILED",
  "INVALID_INPUT"
] as const) {
  check(editorialPersistenceErrorCodes.includes(code), `${code} is part of the typed error contract.`);
}

const error = new EditorialPersistenceError("OPTIMISTIC_CONCURRENCY_CONFLICT", "Safe message", {
  retryable: true,
  details: { editorialItemId: "item_1", revisionNumber: 2 }
});
check(error.retryable, "Optimistic conflict is retryable.");
check(JSON.stringify(error).includes("postgresql://") === false, "Typed errors do not serialize database URLs by default.");

for (const decision of [
  "CREATE_ITEM_AND_REVISION",
  "SKIP_ALREADY_LINKED",
  "BLOCK_DUPLICATE_TARGET",
  "BLOCK_ORPHAN",
  "BLOCK_FAMILY_MISMATCH",
  "BLOCK_MISSING_REQUIRED_SOURCE",
  "LEGACY_PUBLIC_REAPPROVAL_REQUIRED",
  "PRIVATE_INTERNAL_NOTE",
  "ARCHIVED_NO_PUBLICATION",
  "MANUAL_REVIEW_REQUIRED"
] as const) {
  check(editorialBackfillPlanDecisions.includes(decision), `${decision} is part of the dry-run planner contract.`);
}

console.log(`Editorial persistence service contract: PASS (${checks} checks).`);

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}
