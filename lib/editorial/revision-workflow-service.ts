import "server-only";

import { createHash } from "node:crypto";
import { Prisma, Role } from "@prisma/client";
import { db } from "@/lib/db/prisma";
import {
  parseEditorialContentFamily,
  toPrismaEditorialApprovalDecision,
  toPrismaEditorialPublicationAction,
  toPrismaEditorialRevisionSource,
  toPrismaEditorialWorkflowStatus
} from "@/lib/editorial/persistence-mapping";
import { evaluatePublicationGate } from "@/lib/editorial/publication-gate";
import { evaluateEditorialTransition } from "@/lib/editorial/workflow-contract";
import { canReadEditorialReviewCenter } from "@/lib/editorial/review-center-query-service";
import { isEditorialRevisionWorkflowError, revisionWorkflowError } from "@/lib/editorial/revision-workflow-errors";
import {
  editorialRevisionMutationFeatureFlag,
  type CreateHumanEditorialRevisionInput,
  type EditorialRevisionMutationCapability,
  type EditorialRevisionMutationContext,
  type EditorialRevisionMutationEnvironment,
  type EditorialRevisionWorkflowClient,
  type EditorialRevisionWorkflowResult,
  type PublishEditorialRevisionInput,
  type ReviewEditorialRevisionInput,
  type RequestEditorialChangesWorkflowInput
} from "@/lib/editorial/revision-workflow-types";

const auditActionChangesRequested = "editorial.changes_requested";
const auditActionRevisionCreated = "editorial.revision_created";
const auditActionResubmitted = "editorial.resubmitted_for_review";
const auditActionLegalReviewed = "editorial.legal_reviewed";
const auditActionPublished = "editorial.published";
const maxIdempotencyKeyLength = 120;

type LoadedItem = {
  id: string;
  contentFamily: ReturnType<typeof parseEditorialContentFamily>;
  workflowStatus: "IDEA" | "AI_DRAFT" | "IN_REVIEW" | "CHANGES_REQUESTED" | "APPROVED" | "SCHEDULED" | "PUBLISHED" | "ARCHIVED";
  currentRevisionNumber: number | null;
  publicVisibilityAllowed: boolean;
  version: number;
};

type LoadedRevision = {
  id: string;
  revisionNumber: number;
  sourceType: string;
  title: string;
  summary: string | null;
  content: string;
  structuredMetadata: Prisma.JsonValue | null;
  contentHash: string;
  contentScore: number | null;
  uniquenessScore: number | null;
};

type IdempotencyMetadata = {
  operation: "changes_request" | "human_revision";
  idempotencyDigest: string;
  payloadDigest: string;
  itemFingerprint: string;
  previousStatus: string;
  newStatus: string;
  previousRevisionNumber: number;
  newRevisionNumber: number;
  revisionSource?: "HUMAN";
  scoreState?: "PENDING_REMEASUREMENT";
};

type AuditMetadata = Record<string, string | number | boolean | null>;

export function canCreateEditorialRevision(role?: Role | null) {
  return canReadEditorialReviewCenter(role);
}

export function canRequestEditorialRevisionChanges(role?: Role | null) {
  return canReadEditorialReviewCenter(role);
}

export function canLegallyReviewEditorialRevision(role?: Role | null) {
  return role === "LAWYER";
}

export function canPublishEditorialRevision(role?: Role | null) {
  return role === "SUPER_ADMIN" || role === "ADMIN";
}

export function editorialRevisionMutationsEnabled(input: EditorialRevisionMutationEnvironment = { env: process.env, databaseUrl: process.env.DATABASE_URL }) {
  if (input.env[editorialRevisionMutationFeatureFlag] !== "true") return false;
  if (input.env.NODE_ENV === "production" || input.env.APP_ENV === "production") return false;
  const databaseUrl = input.databaseUrl ?? input.env.DATABASE_URL ?? "";
  if (hasRemoteStagingSignal(databaseUrl, input.env) && input.env[editorialRevisionMutationFeatureFlag] !== "true") return false;
  return true;
}

export function assertEditorialRevisionMutationAllowed(context: EditorialRevisionMutationContext, capability: EditorialRevisionMutationCapability) {
  const environment = context.environment ?? { env: process.env, databaseUrl: process.env.DATABASE_URL };
  if (environment.env.NODE_ENV === "production" || environment.env.APP_ENV === "production") {
    throw revisionWorkflowError("PRODUCTION_MUTATION_BLOCKED", "Editorial revision mutations are blocked in production.");
  }
  if (hasRemoteStagingSignal(environment.databaseUrl ?? environment.env.DATABASE_URL ?? "", environment.env) && environment.env[editorialRevisionMutationFeatureFlag] !== "true") {
    throw revisionWorkflowError("REMOTE_STAGING_MUTATION_BLOCKED", "Editorial revision mutations are blocked on real staging.");
  }
  if (!editorialRevisionMutationsEnabled(environment)) {
    throw revisionWorkflowError("FEATURE_DISABLED", "Editorial revision mutations are disabled.");
  }
  if (!context.originVerified) throw revisionWorkflowError("INVALID_INPUT", "Origin verification is required.");
  if (!context.csrfVerified) throw revisionWorkflowError("INVALID_INPUT", "CSRF verification is required.");
  if (capability === "revision_create" && !canCreateEditorialRevision(context.actor.role)) {
    throw revisionWorkflowError("ACTOR_ROLE_NOT_ALLOWED", "Actor cannot create editorial revisions.");
  }
  if (capability === "changes_request" && !canRequestEditorialRevisionChanges(context.actor.role)) {
    throw revisionWorkflowError("ACTOR_ROLE_NOT_ALLOWED", "Actor cannot request editorial changes.");
  }
  if (capability === "legal_approval" && !canLegallyReviewEditorialRevision(context.actor.role)) {
    throw revisionWorkflowError("ACTOR_ROLE_NOT_ALLOWED", "Actor cannot legally review editorial revisions.");
  }
  if (capability === "publication" && !canPublishEditorialRevision(context.actor.role)) {
    throw revisionWorkflowError("ACTOR_ROLE_NOT_ALLOWED", "Actor cannot publish editorial revisions.");
  }
}

export function createEditorialRevisionWorkflowService(client: EditorialRevisionWorkflowClient = db) {
  return {
    requestEditorialChanges: (input: RequestEditorialChangesWorkflowInput) =>
      runMutation(client, (tx) => requestEditorialChanges(tx, input)),
    createHumanEditorialRevision: (input: CreateHumanEditorialRevisionInput) =>
      runMutation(client, (tx) => createHumanEditorialRevision(tx, input)),
    reviewEditorialRevision: (input: ReviewEditorialRevisionInput) =>
      runMutation(client, (tx) => reviewEditorialRevision(tx, input)),
    publishEditorialRevision: (input: PublishEditorialRevisionInput) =>
      runMutation(client, (tx) => publishEditorialRevision(tx, input))
  };
}

async function runMutation<T>(client: EditorialRevisionWorkflowClient, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    if (isSqliteRuntime()) return await client.$transaction((tx) => operation(tx));
    return await client.$transaction((tx) => operation(tx), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isEditorialRevisionWorkflowError(error)) throw error;
    if (isPrismaConflict(error)) {
      throw revisionWorkflowError("EDITORIAL_CONFLICT", "Editorial item changed during mutation.", { retryable: true });
    }
    throw revisionWorkflowError("TRANSACTION_FAILED", "Editorial revision workflow transaction failed.", { cause: error });
  }
}

async function requestEditorialChanges(tx: Prisma.TransactionClient, input: RequestEditorialChangesWorkflowInput): Promise<EditorialRevisionWorkflowResult> {
  assertEditorialRevisionMutationAllowed(input.context, "changes_request");
  validateIdempotencyKey(input.idempotencyKey);
  const actor = await assertActor(tx, input.context.actor.userId, "changes_request");
  const reason = normalizeText(input.reason, { min: 10, max: 2000, field: "reason" });
  const item = await loadItem(tx, input.itemId);
  const current = await loadCurrentRevision(tx, item);
  const idempotency = idempotencyMetadata("changes_request", input.idempotencyKey, {
    itemFingerprint: fingerprint(item.id),
    expectedItemVersion: input.expectedItemVersion,
    expectedCurrentRevisionNumber: input.expectedCurrentRevisionNumber,
    reasonDigest: digest(reason)
  }, {
    previousStatus: item.workflowStatus,
    newStatus: "CHANGES_REQUESTED",
    previousRevisionNumber: current.revisionNumber,
    newRevisionNumber: current.revisionNumber
  });
  const replay = await findIdempotentReplay(tx, item.id, auditActionChangesRequested, idempotency);
  if (replay) return replay;
  assertExpectedVersion(item, input.expectedItemVersion);
  assertExpectedRevision(item, input.expectedCurrentRevisionNumber);
  assertTransition(item.workflowStatus, "CHANGES_REQUESTED");

  const updated = await updateItem(tx, item, actor.id, "CHANGES_REQUESTED", {});
  await writeAudit(tx, actor.id, auditActionChangesRequested, item.id, {
    ...idempotency,
    actorRoleClass: actor.role,
    reasonDigest: digest(reason)
  });
  return result(updated, current.revisionNumber, false);
}

async function createHumanEditorialRevision(tx: Prisma.TransactionClient, input: CreateHumanEditorialRevisionInput): Promise<EditorialRevisionWorkflowResult> {
  assertEditorialRevisionMutationAllowed(input.context, "revision_create");
  validateIdempotencyKey(input.idempotencyKey);
  const actor = await assertActor(tx, input.context.actor.userId, "revision_create");
  const title = normalizeText(input.title, { min: 5, max: 180, field: "title" });
  const summary = normalizeOptional(input.summary, 600);
  const content = normalizeText(input.content, { min: 50, max: 120000, field: "content" });
  const changeSummary = normalizeText(input.changeSummary, { min: 10, max: 1000, field: "changeSummary" });
  assertSafeContent(content);
  assertSafeContent(title);
  if (summary) assertSafeContent(summary);
  const item = await loadItem(tx, input.itemId);
  const current = await loadCurrentRevision(tx, item);
  const nextRevisionNumber = current.revisionNumber + 1;
  const nextStatus = item.workflowStatus === "CHANGES_REQUESTED" ? "IN_REVIEW" : item.workflowStatus;
  const idempotency = idempotencyMetadata("human_revision", input.idempotencyKey, {
    itemFingerprint: fingerprint(item.id),
    expectedItemVersion: input.expectedItemVersion,
    expectedCurrentRevisionNumber: input.expectedCurrentRevisionNumber,
    titleDigest: digest(title),
    summaryDigest: digest(summary ?? ""),
    contentDigest: digest(content),
    changeSummaryDigest: digest(changeSummary)
  }, {
    previousStatus: item.workflowStatus,
    newStatus: nextStatus,
    previousRevisionNumber: current.revisionNumber,
    newRevisionNumber: nextRevisionNumber,
    revisionSource: "HUMAN",
    scoreState: "PENDING_REMEASUREMENT"
  });
  const replay = await findIdempotentReplay(tx, item.id, auditActionRevisionCreated, idempotency);
  if (replay) return replay;
  assertExpectedVersion(item, input.expectedItemVersion);
  assertExpectedRevision(item, input.expectedCurrentRevisionNumber);
  assertTransition(item.workflowStatus, nextStatus, true);
  const structuredMetadata = revisionMetadata(current.structuredMetadata);
  const contentHash = revisionContentHash({ title, summary, content, structuredMetadata });
  const revision = await tx.editorialRevision.create({
    data: {
      editorialItemId: item.id,
      revisionNumber: nextRevisionNumber,
      sourceType: toPrismaEditorialRevisionSource("HUMAN"),
      title,
      summary,
      content,
      structuredMetadata,
      contentHash,
      changeSummary,
      contentScore: null,
      uniquenessScore: null,
      createdByUserId: actor.id
    },
    select: { id: true }
  });
  const updated = await updateItem(tx, item, actor.id, nextStatus, { currentRevisionNumber: nextRevisionNumber });
  await writeAudit(tx, actor.id, auditActionRevisionCreated, item.id, {
    ...idempotency,
    revisionIdFingerprint: fingerprint(revision.id),
    actorRoleClass: actor.role
  });
  if (item.workflowStatus === "CHANGES_REQUESTED" && nextStatus === "IN_REVIEW") {
    await writeAudit(tx, actor.id, auditActionResubmitted, item.id, {
      ...idempotency,
      actionKind: "resubmit",
      actorRoleClass: actor.role
    });
  }
  return result(updated, nextRevisionNumber, false);
}

async function reviewEditorialRevision(tx: Prisma.TransactionClient, input: ReviewEditorialRevisionInput): Promise<EditorialRevisionWorkflowResult> {
  assertEditorialRevisionMutationAllowed(input.context, "legal_approval");
  validateIdempotencyKey(input.idempotencyKey);
  const actor = await assertActor(tx, input.context.actor.userId, "legal_approval");
  const reason = normalizeOptional(input.reason, 2000);
  const item = await loadItem(tx, input.itemId);
  const current = await loadCurrentRevision(tx, item);
  const nextStatus = input.decision === "APPROVED" ? "APPROVED" : input.decision === "REJECTED" ? "ARCHIVED" : "CHANGES_REQUESTED";
  const idempotency = idempotencyMetadata("changes_request", input.idempotencyKey, {
    itemFingerprint: fingerprint(item.id),
    expectedItemVersion: input.expectedItemVersion,
    expectedCurrentRevisionNumber: input.expectedCurrentRevisionNumber,
    decision: input.decision,
    reasonDigest: digest(reason ?? "")
  }, {
    previousStatus: item.workflowStatus,
    newStatus: nextStatus,
    previousRevisionNumber: current.revisionNumber,
    newRevisionNumber: current.revisionNumber
  });
  const replay = await findIdempotentReplay(tx, item.id, auditActionLegalReviewed, idempotency);
  if (replay) return replay;
  assertExpectedVersion(item, input.expectedItemVersion);
  assertExpectedRevision(item, input.expectedCurrentRevisionNumber);
  assertTransition(item.workflowStatus, nextStatus);

  await tx.editorialApproval.updateMany({
    where: { editorialItemId: item.id, invalidatedAt: null },
    data: { invalidatedAt: new Date() }
  });
  await tx.editorialApproval.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: current.id,
      decision: toPrismaEditorialApprovalDecision(input.decision),
      reviewedByUserId: actor.id,
      reason,
      metadata: {
        currentRevisionNumber: current.revisionNumber,
        idempotencyDigest: idempotency.idempotencyDigest,
        payloadDigest: idempotency.payloadDigest
      }
    }
  });
  const updated = await updateItem(tx, item, actor.id, nextStatus, {});
  await writeAudit(tx, actor.id, auditActionLegalReviewed, item.id, {
    ...idempotency,
    actorRoleClass: actor.role,
    decision: input.decision,
    reasonDigest: digest(reason ?? "")
  });
  return result(updated, current.revisionNumber, false);
}

async function publishEditorialRevision(tx: Prisma.TransactionClient, input: PublishEditorialRevisionInput): Promise<EditorialRevisionWorkflowResult> {
  assertEditorialRevisionMutationAllowed(input.context, "publication");
  validateIdempotencyKey(input.idempotencyKey);
  const actor = await assertActor(tx, input.context.actor.userId, "publication");
  const item = await loadItem(tx, input.itemId);
  const current = await loadCurrentRevision(tx, item);
  const idempotency = idempotencyMetadata("changes_request", input.idempotencyKey, {
    itemFingerprint: fingerprint(item.id),
    expectedItemVersion: input.expectedItemVersion,
    expectedCurrentRevisionNumber: input.expectedCurrentRevisionNumber
  }, {
    previousStatus: item.workflowStatus,
    newStatus: "PUBLISHED",
    previousRevisionNumber: current.revisionNumber,
    newRevisionNumber: current.revisionNumber
  });
  const replay = await findIdempotentReplay(tx, item.id, auditActionPublished, idempotency);
  if (replay) return replay;
  assertExpectedVersion(item, input.expectedItemVersion);
  assertExpectedRevision(item, input.expectedCurrentRevisionNumber);
  assertTransition(item.workflowStatus, "PUBLISHED", true);
  const approval = await tx.editorialApproval.findFirst({
    where: {
      editorialItemId: item.id,
      editorialRevisionId: current.id,
      decision: "APPROVED",
      invalidatedAt: null
    },
    select: { reviewedByUserId: true, createdAt: true }
  });
  if (!approval) throw revisionWorkflowError("LEGAL_APPROVAL_MISSING", "Current revision has no valid legal approval.");
  const gate = evaluatePublicationGate({
    workflowStatus: item.workflowStatus,
    legalApprovalPresent: true,
    approvedByUserIdPresent: Boolean(approval.reviewedByUserId),
    approvedAtPresent: Boolean(approval.createdAt),
    currentRevisionMatchesApprovedRevision: true,
    contentScore: current.contentScore ?? 0,
    uniquenessScore: current.uniquenessScore ?? 0,
    sourceRequirementsSatisfied: sourceRequirementsSatisfied(current.structuredMetadata),
    legalRiskFlagsResolved: legalRisksResolved(current.structuredMetadata),
    riskFlags: [],
    technicalSeoPassed: technicalSeoPassed(current.structuredMetadata),
    canonicalValid: canonicalValid(current.structuredMetadata),
    schemaValid: schemaValid(current.structuredMetadata),
    slugValid: slugValid(current.structuredMetadata),
    internalLinksValid: internalLinksValid(current.structuredMetadata),
    noindexRequested: !item.publicVisibilityAllowed,
    scheduledAt: null,
    currentTime: new Date(),
    contentFamily: item.contentFamily,
    publicVisibilityAllowed: item.publicVisibilityAllowed
  });
  if (!gate.allowed) {
    throw revisionWorkflowError("PUBLICATION_GATE_BLOCKED", "Publication gate blocked current revision.", {
      details: { blockingReasons: gate.blockingReasons.join(",") }
    });
  }
  await tx.editorialPublication.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: current.id,
      action: toPrismaEditorialPublicationAction("PUBLISHED"),
      publishedAt: new Date(),
      performedByUserId: actor.id,
      idempotencyKey: input.idempotencyKey,
      metadata: {
        idempotencyDigest: idempotency.idempotencyDigest,
        payloadDigest: idempotency.payloadDigest,
        gate
      }
    }
  });
  const updated = await updateItem(tx, item, actor.id, "PUBLISHED", {});
  await writeAudit(tx, actor.id, auditActionPublished, item.id, {
    ...idempotency,
    actorRoleClass: actor.role,
    sitemapEligible: gate.sitemapEligible
  });
  return result(updated, current.revisionNumber, false);
}

async function assertActor(tx: Prisma.TransactionClient, userId: string, capability: "revision_create" | "changes_request" | "legal_approval" | "publication") {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true } });
  if (!user) throw revisionWorkflowError("ACTOR_NOT_FOUND", "Editorial actor was not found.");
  if (!user.isActive) throw revisionWorkflowError("ACTOR_INACTIVE", "Editorial actor is inactive.");
  const allowed = capability === "revision_create"
    ? canCreateEditorialRevision(user.role)
    : capability === "changes_request"
      ? canRequestEditorialRevisionChanges(user.role)
      : capability === "legal_approval"
        ? canLegallyReviewEditorialRevision(user.role)
        : canPublishEditorialRevision(user.role);
  if (!allowed) throw revisionWorkflowError("ACTOR_ROLE_NOT_ALLOWED", "Editorial actor is not allowed for this operation.");
  return user;
}

async function loadItem(tx: Prisma.TransactionClient, itemId: string): Promise<LoadedItem> {
  const item = await tx.editorialItem.findUnique({
    where: { id: itemId },
    select: { id: true, contentFamily: true, workflowStatus: true, currentRevisionNumber: true, publicVisibilityAllowed: true, version: true }
  });
  if (!item) throw revisionWorkflowError("EDITORIAL_ITEM_NOT_FOUND", "Editorial item was not found.");
  return { ...item, contentFamily: parseEditorialContentFamily(item.contentFamily), workflowStatus: item.workflowStatus };
}

async function loadCurrentRevision(tx: Prisma.TransactionClient, item: LoadedItem): Promise<LoadedRevision> {
  if (!item.currentRevisionNumber) throw revisionWorkflowError("CURRENT_REVISION_MISSING", "Current revision is missing.");
  const revision = await tx.editorialRevision.findUnique({
    where: { editorialItemId_revisionNumber: { editorialItemId: item.id, revisionNumber: item.currentRevisionNumber } },
    select: { id: true, revisionNumber: true, sourceType: true, title: true, summary: true, content: true, structuredMetadata: true, contentHash: true, contentScore: true, uniquenessScore: true }
  });
  if (!revision) throw revisionWorkflowError("CURRENT_REVISION_MISSING", "Current revision is missing.");
  return revision;
}

function assertExpectedVersion(item: LoadedItem, expected: number) {
  if (item.version !== expected) {
    throw revisionWorkflowError("EDITORIAL_CONFLICT", "Editorial item version is stale.", { retryable: true });
  }
}

function assertExpectedRevision(item: LoadedItem, expected: number) {
  if (item.currentRevisionNumber !== expected) {
    throw revisionWorkflowError("REVISION_CONFLICT", "Editorial current revision is stale.", { retryable: true });
  }
}

function assertTransition(from: LoadedItem["workflowStatus"], to: LoadedItem["workflowStatus"], allowNoop = false) {
  if (allowNoop && from === to) return;
  const decision = evaluateEditorialTransition({ from, to, viaPublicationGate: false });
  if (!decision.allowed) {
    throw revisionWorkflowError("INVALID_WORKFLOW_TRANSITION", "Editorial workflow transition is not allowed.", {
      details: { from, to }
    });
  }
}

async function updateItem(
  tx: Prisma.TransactionClient,
  item: LoadedItem,
  actorUserId: string,
  status: LoadedItem["workflowStatus"],
  extra: { currentRevisionNumber?: number }
): Promise<LoadedItem> {
  const updated = await tx.editorialItem.updateMany({
    where: { id: item.id, version: item.version, currentRevisionNumber: item.currentRevisionNumber },
    data: {
      workflowStatus: toPrismaEditorialWorkflowStatus(status),
      version: { increment: 1 },
      currentRevisionNumber: extra.currentRevisionNumber ?? item.currentRevisionNumber,
      updatedByUserId: actorUserId
    }
  });
  if (updated.count !== 1) {
    throw revisionWorkflowError("EDITORIAL_CONFLICT", "Editorial item changed during update.", { retryable: true });
  }
  return loadItem(tx, item.id);
}

async function writeAudit(tx: Prisma.TransactionClient, actorUserId: string, action: string, itemId: string, metadata: AuditMetadata) {
  try {
    await tx.auditLog.create({
      data: {
        actorId: actorUserId,
        action,
        entityType: "EditorialItem",
        entityId: itemId,
        metadata
      }
    });
  } catch (error) {
    throw revisionWorkflowError("AUDIT_WRITE_FAILED", "Editorial audit write failed.", { cause: error });
  }
}

async function findIdempotentReplay(
  tx: Prisma.TransactionClient,
  itemId: string,
  action: string,
  idempotency: IdempotencyMetadata
): Promise<EditorialRevisionWorkflowResult | null> {
  const rows = await tx.auditLog.findMany({
    where: { entityType: "EditorialItem", entityId: itemId, action },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { metadata: true }
  });
  for (const row of rows) {
    const metadata = auditRecord(row.metadata);
    if (metadata.idempotencyDigest !== idempotency.idempotencyDigest) continue;
    if (metadata.payloadDigest !== idempotency.payloadDigest) {
      throw revisionWorkflowError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used with different payload.");
    }
    const latest = await loadItem(tx, itemId);
    return result(latest, idempotency.newRevisionNumber, true);
  }
  return null;
}

function auditRecord(value: Prisma.JsonValue | null): Partial<IdempotencyMetadata> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return {
    idempotencyDigest: typeof value.idempotencyDigest === "string" ? value.idempotencyDigest : undefined,
    payloadDigest: typeof value.payloadDigest === "string" ? value.payloadDigest : undefined
  };
}

function idempotencyMetadata(
  operation: IdempotencyMetadata["operation"],
  idempotencyKey: string,
  payload: Record<string, string | number | boolean | null>,
  state: Omit<IdempotencyMetadata, "operation" | "idempotencyDigest" | "payloadDigest" | "itemFingerprint">
): IdempotencyMetadata {
  return {
    operation,
    idempotencyDigest: digest(idempotencyKey),
    payloadDigest: digest(stableStringify(payload)),
    itemFingerprint: typeof payload.itemFingerprint === "string" ? payload.itemFingerprint : "",
    ...state
  };
}

function result(item: LoadedItem, revisionNumber: number, replayed: boolean): EditorialRevisionWorkflowResult {
  return {
    editorialItemId: item.id,
    status: item.workflowStatus,
    version: item.version,
    currentRevisionNumber: item.currentRevisionNumber ?? revisionNumber,
    revisionNumber,
    replayed
  };
}

function revisionMetadata(current: Prisma.JsonValue | null): Prisma.InputJsonObject {
  const base = jsonObject(current);
  return {
    ...base,
    qualityEvaluation: {
      status: "PENDING",
      reason: "HUMAN_REVISION_REQUIRES_REMEASUREMENT"
    },
    scoreState: "PENDING_REMEASUREMENT",
    previousScoresInvalidated: true
  };
}

function sourceRequirementsSatisfied(metadata: Prisma.JsonValue | null) {
  const record = jsonRecord(metadata);
  if (Array.isArray(record.sources)) return record.sources.length > 0;
  if (Array.isArray(record.sourceReferenceFingerprints)) return record.sourceReferenceFingerprints.length > 0;
  return record.sourceStatus === "SUFFICIENT" || record.sourceStatus === "VERIFIED";
}

function legalRisksResolved(metadata: Prisma.JsonValue | null) {
  const record = jsonRecord(metadata);
  const risks = Array.isArray(record.risks) ? record.risks : [];
  return risks.every((risk) => {
    if (!risk || typeof risk !== "object" || Array.isArray(risk)) return true;
    const item = risk as Record<string, unknown>;
    return item.resolved === true || item.level === "INFO" || item.level === "LOW";
  });
}

function technicalSeoPassed(metadata: Prisma.JsonValue | null) {
  return slugValid(metadata) && canonicalValid(metadata) && schemaValid(metadata) && internalLinksValid(metadata);
}

function slugValid(metadata: Prisma.JsonValue | null) {
  const value = jsonRecord(metadata).slug;
  return typeof value === "string" && /^\/[a-z0-9/-]+$|^[a-z0-9-]+$/i.test(value);
}

function canonicalValid(metadata: Prisma.JsonValue | null) {
  const value = jsonRecord(metadata).canonical;
  return typeof value === "string" && /^https:\/\//i.test(value);
}

function schemaValid(metadata: Prisma.JsonValue | null) {
  const value = jsonRecord(metadata).schema;
  return Boolean(value && typeof value === "object");
}

function internalLinksValid(metadata: Prisma.JsonValue | null) {
  const value = jsonRecord(metadata).internalLinks;
  return Array.isArray(value) && value.length > 0;
}

function jsonRecord(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function jsonObject(value: Prisma.JsonValue | null): Prisma.InputJsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries: Array<[string, Prisma.InputJsonValue | null]> = [];
  for (const [key, entry] of Object.entries(value)) {
    if (isPrototypePollutionKey(key)) continue;
    if (entry === undefined) continue;
    entries.push([key, entry === null ? null : toInputJson(entry)]);
  }
  return Object.fromEntries(entries);
}

function toInputJson(value: Exclude<Prisma.JsonValue, null>): Prisma.InputJsonValue {
  if (Array.isArray(value)) return value.map((entry) => entry === null ? null : toInputJson(entry));
  if (typeof value === "object") return jsonObject(value);
  return value;
}

function normalizeText(value: string, limits: { min: number; max: number; field: string }) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length < limits.min || normalized.length > limits.max) {
    throw revisionWorkflowError("INVALID_INPUT", `${limits.field} is outside the allowed length.`);
  }
  if (!normalized.replace(/<[^>]*>/g, "").trim()) {
    throw revisionWorkflowError("INVALID_INPUT", `${limits.field} cannot be HTML-only.`);
  }
  return normalized;
}

function normalizeOptional(value: string | null, max: number) {
  const normalized = (value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length > max) throw revisionWorkflowError("INVALID_INPUT", "Optional field is too long.");
  return normalized;
}

function assertSafeContent(value: string) {
  if (/<\s*script\b/i.test(value) || /<\s*style\b/i.test(value) || /\son[a-z]+\s*=/i.test(value) || /javascript\s*:/i.test(value)) {
    throw revisionWorkflowError("INVALID_INPUT", "Unsafe HTML payload is not allowed.");
  }
  if (/(__proto__|constructor|prototype)/i.test(value)) {
    throw revisionWorkflowError("INVALID_INPUT", "Unsafe object key payload is not allowed.");
  }
}

function validateIdempotencyKey(value: string) {
  if (!value || value.length > maxIdempotencyKeyLength || !/^[a-zA-Z0-9:_-]{12,120}$/.test(value)) {
    throw revisionWorkflowError("IDEMPOTENCY_KEY_REQUIRED", "A bounded idempotency key is required.");
  }
}

function revisionContentHash(input: { title: string; summary: string | null; content: string; structuredMetadata: Prisma.InputJsonObject }) {
  return digest(stableStringify(input));
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function fingerprint(value: string) {
  return digest(value).slice(0, 16);
}

function isPrototypePollutionKey(value: string) {
  return value === "__proto__" || value === "constructor" || value === "prototype";
}

function isSqliteRuntime() {
  return (process.env.DATABASE_URL ?? "").startsWith("file:");
}

function isPrismaConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code);
}

function hasRemoteStagingSignal(databaseUrl: string, env: Record<string, string | undefined>) {
  const lower = databaseUrl.toLowerCase();
  const expectedRef = env.STAGING_EXPECTED_PROJECT_REF?.toLowerCase();
  if (expectedRef && lower.includes(expectedRef)) return true;
  return lower.includes("supabase.") || lower.includes("rasit-sengun-staging");
}

export const editorialRevisionWorkflowService = createEditorialRevisionWorkflowService();
