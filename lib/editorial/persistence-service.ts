import { Prisma, PrismaClient, Role } from "@prisma/client";
import { db } from "@/lib/db/prisma";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import { editorialError, isEditorialPersistenceError } from "@/lib/editorial/persistence-errors";
import {
  parseEditorialContentFamily,
  parseEditorialRevisionSource,
  parseEditorialWorkflowStatus,
  toPrismaEditorialApprovalDecision,
  toPrismaEditorialContentFamily,
  toPrismaEditorialPublicationAction,
  toPrismaEditorialRevisionSource,
  toPrismaEditorialWorkflowStatus
} from "@/lib/editorial/persistence-mapping";
import {
  evaluatePublicationGate,
  type PublicationGateInput,
  type PublicationGateResult
} from "@/lib/editorial/publication-gate";
import {
  canEditorialActor,
  evaluateEditorialTransition,
  type EditorialCapability,
  type EditorialUserRole,
  type EditorialWorkflowStatus
} from "@/lib/editorial/workflow-contract";
import type {
  AppendEditorialRevisionInput,
  ApproveEditorialRevisionInput,
  ArchiveEditorialItemInput,
  CreateEditorialItemInput,
  DueScheduledPublication,
  EditorialMutationResult,
  EditorialPublicationResult,
  EditorialTargetIdentity,
  PublishEditorialRevisionInput,
  RejectEditorialRevisionInput,
  RequestEditorialChangesInput,
  ScheduleEditorialPublicationInput,
  SubmitEditorialItemForReviewInput
} from "@/lib/editorial/persistence-types";

type Transaction = Prisma.TransactionClient;
type Client = PrismaClient;
type AuditMetadata = Record<string, string | number | boolean | null | string[]>;

type LoadedItem = {
  id: string;
  contentFamily: EditorialContentFamily;
  workflowStatus: EditorialWorkflowStatus;
  currentRevisionNumber: number | null;
  version: number;
  publicVisibilityAllowed: boolean;
};

export function createEditorialPersistenceService(client: Client = db) {
  return {
    createEditorialItemWithInitialRevision: (input: CreateEditorialItemInput) =>
      runMutation(client, (tx) => createEditorialItemWithInitialRevision(tx, input)),
    appendEditorialRevision: (input: AppendEditorialRevisionInput) =>
      runMutation(client, (tx) => appendEditorialRevision(tx, input)),
    submitEditorialItemForReview: (input: SubmitEditorialItemForReviewInput) =>
      runMutation(client, (tx) => submitEditorialItemForReview(tx, input)),
    requestEditorialChanges: (input: RequestEditorialChangesInput) =>
      runMutation(client, (tx) => requestEditorialChanges(tx, input)),
    approveEditorialRevision: (input: ApproveEditorialRevisionInput) =>
      runMutation(client, (tx) => approveEditorialRevision(tx, input)),
    rejectEditorialRevision: (input: RejectEditorialRevisionInput) =>
      runMutation(client, (tx) => rejectEditorialRevision(tx, input)),
    archiveEditorialItem: (input: ArchiveEditorialItemInput) =>
      runMutation(client, (tx) => archiveEditorialItem(tx, input)),
    scheduleEditorialPublication: (input: ScheduleEditorialPublicationInput) =>
      runMutation(client, (tx) => scheduleEditorialPublication(tx, input)),
    publishEditorialRevision: (input: PublishEditorialRevisionInput) =>
      runMutation(client, (tx) => publishEditorialRevision(tx, input)),
    findDueScheduledPublications: (now: Date, limit: number) => findDueScheduledPublications(client, now, limit)
  };
}

async function runMutation<T>(client: Client, operation: (tx: Transaction) => Promise<T>) {
  try {
    if (isSqliteRuntime()) return await client.$transaction((tx) => operation(tx));
    return await client.$transaction((tx) => operation(tx), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isEditorialPersistenceError(error)) throw error;
    if (isPrismaConflict(error)) {
      throw editorialError("OPTIMISTIC_CONCURRENCY_CONFLICT", "The editorial item changed before the operation completed.", {
        retryable: true
      });
    }
    throw editorialError("TRANSACTION_FAILED", "The editorial transaction failed.", { cause: error });
  }
}

function isSqliteRuntime() {
  const url = process.env.DATABASE_URL ?? "";
  return url.startsWith("file:");
}

async function createEditorialItemWithInitialRevision(tx: Transaction, input: CreateEditorialItemInput): Promise<EditorialMutationResult> {
  validateText(input.title, "title");
  validateText(input.content, "content");
  validateText(input.contentHash, "contentHash");
  if (input.contentFamily !== input.expectedTargetFamily || input.contentFamily !== input.target.contentFamily) {
    throw editorialError("TARGET_FAMILY_MISMATCH", "The requested content family does not match the target family.");
  }
  if (["APPROVED", "SCHEDULED", "PUBLISHED"].includes(input.initialStatus)) {
    throw editorialError("INVALID_WORKFLOW_TRANSITION", "Initial editorial items cannot start approved or published.");
  }
  if (input.initialStatus === "ARCHIVED") {
    throw editorialError("INVALID_WORKFLOW_TRANSITION", "Archived initial imports require a separate explicit import phase.");
  }

  const actor = await assertActor(tx, input.actorUserId, "create_draft");
  await assertTargetAvailable(tx, input.target, input.publicVisibilityAllowed);

  const item = await tx.editorialItem.create({
    data: {
      contentFamily: toPrismaEditorialContentFamily(input.contentFamily),
      workflowStatus: toPrismaEditorialWorkflowStatus(input.initialStatus),
      currentRevisionNumber: 1,
      version: 1,
      publicVisibilityAllowed: input.publicVisibilityAllowed,
      createdByUserId: actor.id,
      updatedByUserId: actor.id
    }
  });
  const revision = await tx.editorialRevision.create({
    data: revisionCreateData(item.id, 1, actor.id, input)
  });
  await tx.editorialTargetLink.create({ data: targetLinkCreateData(item.id, input.target) });
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.item_created",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, input.contentFamily, null, input.initialStatus)
  });

  return {
    editorialItemId: item.id,
    revisionId: revision.id,
    status: input.initialStatus,
    version: item.version,
    currentRevisionNumber: item.currentRevisionNumber
  };
}

async function appendEditorialRevision(tx: Transaction, input: AppendEditorialRevisionInput): Promise<EditorialMutationResult> {
  validateText(input.title, "title");
  validateText(input.content, "content");
  validateText(input.contentHash, "contentHash");
  const actor = await assertActor(tx, input.actorUserId, "edit_content");
  const item = await loadItem(tx, input.editorialItemId);
  assertExpectedVersion(item, input.expectedItemVersion);
  if (item.currentRevisionNumber !== input.expectedCurrentRevisionNumber) {
    throw editorialError("REVISION_CONFLICT", "The current revision number changed before append.", { retryable: true });
  }

  const nextRevisionNumber = (item.currentRevisionNumber ?? 0) + 1;
  const nextStatus = input.requestedNextStatus ?? (input.sourceType === "AI" ? "AI_DRAFT" : "IN_REVIEW");
  assertTransition(item.workflowStatus, nextStatus, false, true);

  const revision = await tx.editorialRevision.create({
    data: revisionCreateData(item.id, nextRevisionNumber, actor.id, input)
  });
  const updated = await updateItemVersion(tx, item, actor.id, nextStatus, { currentRevisionNumber: nextRevisionNumber });
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.revision_appended",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, nextStatus)
  });
  return mutationResult(updated, revision.id);
}

async function submitEditorialItemForReview(tx: Transaction, input: SubmitEditorialItemForReviewInput): Promise<EditorialMutationResult> {
  const actor = await assertActor(tx, input.actorUserId, "request_review");
  const item = await loadItem(tx, input.editorialItemId);
  assertExpectedVersion(item, input.expectedItemVersion);
  const revision = await loadCurrentRevision(tx, item);
  assertTransition(item.workflowStatus, "IN_REVIEW", false, true);
  const updated = await updateItemVersion(tx, item, actor.id, "IN_REVIEW");
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.review_requested",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "IN_REVIEW")
  });
  return mutationResult(updated, revision.id);
}

async function requestEditorialChanges(tx: Transaction, input: RequestEditorialChangesInput): Promise<EditorialMutationResult> {
  validateText(input.reason, "reason");
  const actor = await assertActor(tx, input.actorUserId, "request_changes");
  const item = await loadItem(tx, input.editorialItemId);
  assertExpectedVersion(item, input.expectedItemVersion);
  const revision = await assertCurrentRevision(tx, item, input.revisionId);
  assertExactStatus(item.workflowStatus, "IN_REVIEW", "APPROVAL_NOT_ALLOWED");
  await tx.editorialApproval.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: revision.id,
      decision: toPrismaEditorialApprovalDecision("CHANGES_REQUESTED"),
      reviewedByUserId: actor.id,
      reason: input.reason
    }
  });
  const updated = await updateItemVersion(tx, item, actor.id, "CHANGES_REQUESTED");
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.changes_requested",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "CHANGES_REQUESTED")
  });
  return mutationResult(updated, revision.id);
}

async function approveEditorialRevision(tx: Transaction, input: ApproveEditorialRevisionInput): Promise<EditorialMutationResult> {
  const actor = await assertActor(tx, input.approvedByUserId, "approve_legal_content");
  const item = await loadItem(tx, input.editorialItemId);
  const revision = await assertCurrentRevision(tx, item, input.revisionId);
  const existing = await tx.editorialApproval.findFirst({
    where: {
      editorialItemId: item.id,
      editorialRevisionId: revision.id,
      reviewedByUserId: actor.id,
      decision: toPrismaEditorialApprovalDecision("APPROVED")
    },
    orderBy: { createdAt: "asc" }
  });
  if (existing && item.workflowStatus === "APPROVED") return mutationResult(item, revision.id);
  assertExpectedVersion(item, input.expectedItemVersion);
  assertExactStatus(item.workflowStatus, "IN_REVIEW", "APPROVAL_NOT_ALLOWED");

  const approval = existing ?? await tx.editorialApproval.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: revision.id,
      decision: toPrismaEditorialApprovalDecision("APPROVED"),
      reviewedByUserId: actor.id,
      reason: cleanOptional(input.comment)
    }
  });
  const updated = await updateItemVersion(tx, item, actor.id, "APPROVED");
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.revision_approved",
    entityId: item.id,
    metadata: { ...baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "APPROVED"), approvalId: approval.id }
  });
  return mutationResult(updated, revision.id);
}

async function rejectEditorialRevision(tx: Transaction, input: RejectEditorialRevisionInput): Promise<EditorialMutationResult> {
  validateText(input.reason, "reason");
  const actor = await assertActor(tx, input.actorUserId, "request_changes");
  const item = await loadItem(tx, input.editorialItemId);
  assertExpectedVersion(item, input.expectedItemVersion);
  const revision = await assertCurrentRevision(tx, item, input.revisionId);
  assertExactStatus(item.workflowStatus, "IN_REVIEW", "APPROVAL_NOT_ALLOWED");
  await tx.editorialApproval.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: revision.id,
      decision: toPrismaEditorialApprovalDecision("REJECTED"),
      reviewedByUserId: actor.id,
      reason: input.reason
    }
  });
  const updated = await updateItemVersion(tx, item, actor.id, "ARCHIVED", { archivedAt: new Date() });
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.revision_rejected",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "ARCHIVED")
  });
  return mutationResult(updated, revision.id);
}

async function archiveEditorialItem(tx: Transaction, input: ArchiveEditorialItemInput): Promise<EditorialMutationResult> {
  const actor = await assertActor(tx, input.actorUserId, "unpublish_or_archive");
  const item = await loadItem(tx, input.editorialItemId);
  assertExpectedVersion(item, input.expectedItemVersion);
  const revision = await loadCurrentRevision(tx, item);
  assertTransition(item.workflowStatus, "ARCHIVED", false, false);
  const now = new Date();
  if (item.workflowStatus === "PUBLISHED") {
    await tx.editorialPublication.create({
      data: {
        editorialItemId: item.id,
        editorialRevisionId: revision.id,
        action: toPrismaEditorialPublicationAction("ARCHIVED"),
        archivedAt: now,
        performedByUserId: actor.id,
        reason: cleanOptional(input.reason),
        idempotencyKey: `archive:${item.id}:${revision.id}`
      }
    });
  }
  const updated = await updateItemVersion(tx, item, actor.id, "ARCHIVED", { archivedAt: now });
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.item_archived",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "ARCHIVED")
  });
  return mutationResult(updated, revision.id);
}

async function scheduleEditorialPublication(tx: Transaction, input: ScheduleEditorialPublicationInput): Promise<EditorialPublicationResult> {
  if (input.scheduledAt.getTime() <= Date.now()) {
    throw editorialError("SCHEDULE_DATE_INVALID", "Scheduled publication date must be in the future.");
  }
  const actor = await assertActor(tx, input.actorUserId, "schedule_publication");
  const item = await loadItem(tx, input.editorialItemId);
  const revision = await assertCurrentRevision(tx, item, input.revisionId);
  const idempotencyKey = `schedule:${item.id}:${revision.id}`;
  const existing = await tx.editorialPublication.findUnique({ where: { idempotencyKey } });
  if (existing && item.workflowStatus === "SCHEDULED") {
    const gate = assertPublicationGate({ ...input.publicationGateInput, workflowStatus: "APPROVED", scheduledAt: null }, item, revision.id);
    return publicationResult(item, revision.id, existing.id, gate, null, existing.scheduledAt);
  }
  assertExpectedVersion(item, input.expectedItemVersion);
  assertExactStatus(item.workflowStatus, "APPROVED", "PUBLICATION_NOT_ALLOWED");
  const gate = assertPublicationGate({ ...input.publicationGateInput, workflowStatus: "APPROVED", scheduledAt: null }, item, revision.id);
  const publication = existing ?? await tx.editorialPublication.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: revision.id,
      action: toPrismaEditorialPublicationAction("SCHEDULED"),
      scheduledAt: input.scheduledAt,
      performedByUserId: actor.id,
      idempotencyKey,
      metadata: gateMetadata(gate)
    }
  });
  const updated = await updateItemVersion(tx, item, actor.id, "SCHEDULED");
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.publication_scheduled",
    entityId: item.id,
    metadata: baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "SCHEDULED")
  });
  return publicationResult(updated, revision.id, publication.id, gate, null, input.scheduledAt);
}

async function publishEditorialRevision(tx: Transaction, input: PublishEditorialRevisionInput): Promise<EditorialPublicationResult> {
  const actor = await assertActor(tx, input.actorUserId, "publish_content");
  const item = await loadItem(tx, input.editorialItemId);
  const revision = await assertCurrentRevision(tx, item, input.revisionId);
  const idempotencyKey = input.idempotencyKey ?? `publish:${item.id}:${revision.id}`;
  const existing = await tx.editorialPublication.findUnique({ where: { idempotencyKey } });
  if (existing && item.workflowStatus === "PUBLISHED") {
    const gate = assertPublicationGate({ ...input.publicationGateInput, workflowStatus: "PUBLISHED", scheduledAt: null }, item, revision.id);
    return publicationResult(item, revision.id, existing.id, gate, existing.publishedAt, null);
  }
  assertExpectedVersion(item, input.expectedItemVersion);
  if (item.workflowStatus !== "APPROVED" && item.workflowStatus !== "SCHEDULED") {
    throw editorialError("PUBLICATION_NOT_ALLOWED", "Only approved or due scheduled items can be published.");
  }
  if (item.workflowStatus === "SCHEDULED") await assertDueSchedule(tx, item.id, revision.id);
  const gate = assertPublicationGate({ ...input.publicationGateInput, workflowStatus: "PUBLISHED", scheduledAt: null }, item, revision.id);
  assertTransition(item.workflowStatus, "PUBLISHED", true, false);
  const now = new Date();
  const publication = existing ?? await tx.editorialPublication.create({
    data: {
      editorialItemId: item.id,
      editorialRevisionId: revision.id,
      action: toPrismaEditorialPublicationAction("PUBLISHED"),
      publishedAt: now,
      performedByUserId: actor.id,
      idempotencyKey,
      metadata: gateMetadata(gate)
    }
  });
  const updated = await updateItemVersion(tx, item, actor.id, "PUBLISHED");
  await writeEditorialAudit(tx, {
    actorUserId: actor.id,
    action: "editorial.revision_published",
    entityId: item.id,
    metadata: {
      ...baseMetadata(item.id, revision.id, item.contentFamily, item.workflowStatus, "PUBLISHED"),
      effectiveIndexMode: gate.effectiveIndexMode,
      sitemapEligible: gate.sitemapEligible
    }
  });
  return publicationResult(updated, revision.id, publication.id, gate, publication.publishedAt, null);
}

async function findDueScheduledPublications(client: Client, now: Date, limit: number): Promise<DueScheduledPublication[]> {
  const boundedLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
  const rows = await client.editorialPublication.findMany({
    where: {
      action: toPrismaEditorialPublicationAction("SCHEDULED"),
      scheduledAt: { lte: now },
      editorialItem: { workflowStatus: toPrismaEditorialWorkflowStatus("SCHEDULED") }
    },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: boundedLimit,
    select: {
      id: true,
      editorialRevisionId: true,
      scheduledAt: true,
      editorialItem: {
        select: { id: true, contentFamily: true, version: true }
      }
    }
  });
  return rows.flatMap((row) => row.scheduledAt ? [{
    editorialItemId: row.editorialItem.id,
    revisionId: row.editorialRevisionId,
    publicationId: row.id,
    scheduledAt: row.scheduledAt,
    contentFamily: parseEditorialContentFamily(row.editorialItem.contentFamily),
    version: row.editorialItem.version
  }] : []);
}

function revisionCreateData(
  editorialItemId: string,
  revisionNumber: number,
  actorUserId: string,
  input: { sourceType: string; title: string; summary?: string | null; content: string; structuredMetadata?: Prisma.InputJsonValue | null; contentHash: string; contentScore?: number | null; uniquenessScore?: number | null; changeSummary?: string | null }
): Prisma.EditorialRevisionCreateInput {
  const sourceType = parseEditorialRevisionSource(input.sourceType);
  return {
    editorialItem: { connect: { id: editorialItemId } },
    revisionNumber,
    sourceType: toPrismaEditorialRevisionSource(sourceType),
    title: input.title.trim(),
    summary: cleanOptional(input.summary),
    content: input.content,
    structuredMetadata: input.structuredMetadata ?? Prisma.JsonNull,
    contentHash: input.contentHash,
    changeSummary: cleanOptional(input.changeSummary),
    contentScore: input.contentScore ?? null,
    uniquenessScore: input.uniquenessScore ?? null,
    createdByUser: { connect: { id: actorUserId } }
  };
}

function targetLinkCreateData(editorialItemId: string, target: EditorialTargetIdentity): Prisma.EditorialTargetLinkUncheckedCreateInput {
  const base = {
    editorialItemId,
    contentFamily: toPrismaEditorialContentFamily(target.contentFamily)
  };
  switch (target.contentFamily) {
    case "PROGRAMMATIC_LANDING":
      return { ...base, cityServiceLandingId: target.cityServiceLandingId };
    case "SERVICE_AREA":
      return { ...base, serviceAreaId: target.serviceAreaId };
    case "ARTICLE":
      return { ...base, articleId: target.articleId };
    case "FAQ":
      return { ...base, faqId: target.faqId };
    case "GLOSSARY_TERM":
      return { ...base, glossaryTermId: target.glossaryTermId };
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return { ...base, knowledgeDocumentId: target.knowledgeDocumentId };
  }
}

async function assertActor(tx: Transaction, userId: string, capability: EditorialCapability) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true } });
  if (!user) throw editorialError("ACTOR_NOT_FOUND", "Editorial actor was not found.");
  if (!user.isActive) throw editorialError("ACTOR_INACTIVE", "Editorial actor is inactive.");
  const role = parseEditorialRole(user.role);
  if (!canEditorialActor({ kind: "USER", role }, capability)) {
    throw editorialError("ACTOR_ROLE_NOT_ALLOWED", "Editorial actor does not have the required capability.", {
      details: { capability }
    });
  }
  return { id: user.id, role };
}

function parseEditorialRole(role: Role): EditorialUserRole {
  switch (role) {
    case Role.SUPER_ADMIN:
    case Role.ADMIN:
    case Role.LAWYER:
    case Role.EDITOR:
    case Role.ASSISTANT:
    case Role.CLIENT:
      return role;
  }
}

async function assertTargetAvailable(tx: Transaction, target: EditorialTargetIdentity, publicVisibilityAllowed: boolean) {
  const family = target.contentFamily;
  if (family === "INTERNAL_NOTE" && publicVisibilityAllowed) {
    throw editorialError("TARGET_FAMILY_MISMATCH", "Internal notes cannot be public.");
  }
  const targetExists = await targetExistsForFamily(tx, target);
  if (!targetExists) throw editorialError("TARGET_NOT_FOUND", "Editorial target was not found.");
  const linked = await targetAlreadyLinked(tx, target);
  if (linked) throw editorialError("TARGET_ALREADY_LINKED", "Editorial target is already linked.");
  await assertKnowledgeSourceType(tx, target);
}

async function targetExistsForFamily(tx: Transaction, target: EditorialTargetIdentity) {
  switch (target.contentFamily) {
    case "PROGRAMMATIC_LANDING":
      return Boolean(await tx.cityServiceLanding.findUnique({ where: { id: target.cityServiceLandingId }, select: { id: true } }));
    case "SERVICE_AREA":
      return Boolean(await tx.serviceArea.findUnique({ where: { id: target.serviceAreaId }, select: { id: true } }));
    case "ARTICLE":
      return Boolean(await tx.article.findUnique({ where: { id: target.articleId }, select: { id: true } }));
    case "FAQ":
      return Boolean(await tx.fAQ.findUnique({ where: { id: target.faqId }, select: { id: true } }));
    case "GLOSSARY_TERM":
      return Boolean(await tx.glossaryTerm.findUnique({ where: { id: target.glossaryTermId }, select: { id: true } }));
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return Boolean(await tx.knowledgeDocument.findUnique({ where: { id: target.knowledgeDocumentId }, select: { id: true } }));
  }
}

async function targetAlreadyLinked(tx: Transaction, target: EditorialTargetIdentity) {
  switch (target.contentFamily) {
    case "PROGRAMMATIC_LANDING":
      return Boolean(await tx.editorialTargetLink.findUnique({ where: { cityServiceLandingId: target.cityServiceLandingId }, select: { id: true } }));
    case "SERVICE_AREA":
      return Boolean(await tx.editorialTargetLink.findUnique({ where: { serviceAreaId: target.serviceAreaId }, select: { id: true } }));
    case "ARTICLE":
      return Boolean(await tx.editorialTargetLink.findUnique({ where: { articleId: target.articleId }, select: { id: true } }));
    case "FAQ":
      return Boolean(await tx.editorialTargetLink.findUnique({ where: { faqId: target.faqId }, select: { id: true } }));
    case "GLOSSARY_TERM":
      return Boolean(await tx.editorialTargetLink.findUnique({ where: { glossaryTermId: target.glossaryTermId }, select: { id: true } }));
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return Boolean(await tx.editorialTargetLink.findUnique({ where: { knowledgeDocumentId: target.knowledgeDocumentId }, select: { id: true } }));
  }
}

async function assertKnowledgeSourceType(tx: Transaction, target: EditorialTargetIdentity) {
  if (!("knowledgeDocumentId" in target)) return;
  const document = await tx.knowledgeDocument.findUnique({ where: { id: target.knowledgeDocumentId }, select: { sourceType: true } });
  if (!document) throw editorialError("TARGET_NOT_FOUND", "Knowledge target was not found.");
  const sourceType = String(document.sourceType);
  const allowedByFamily: Record<Extract<EditorialContentFamily, "PETITION_TEMPLATE" | "DOCUMENT_TEMPLATE" | "COURT_DECISION" | "KNOWLEDGE_DOCUMENT" | "INTERNAL_NOTE">, readonly string[]> = {
    PETITION_TEMPLATE: ["PETITION"],
    DOCUMENT_TEMPLATE: ["TEMPLATE"],
    COURT_DECISION: ["SUPREME_COURT", "COUNCIL_OF_STATE", "CONSTITUTIONAL_COURT", "ECHR"],
    KNOWLEDGE_DOCUMENT: ["LAW", "REGULATION", "SUPREME_COURT", "COUNCIL_OF_STATE", "CONSTITUTIONAL_COURT", "ECHR", "ARTICLE", "SERVICE", "FAQ", "CALCULATOR", "OTHER"],
    INTERNAL_NOTE: ["NOTE"]
  };
  if (!allowedByFamily[target.contentFamily].includes(sourceType)) {
    throw editorialError("TARGET_FAMILY_MISMATCH", "Knowledge document source type does not match the editorial family.");
  }
}

async function loadItem(tx: Transaction, editorialItemId: string): Promise<LoadedItem> {
  const item = await tx.editorialItem.findUnique({
    where: { id: editorialItemId },
    select: { id: true, contentFamily: true, workflowStatus: true, currentRevisionNumber: true, version: true, publicVisibilityAllowed: true }
  });
  if (!item) throw editorialError("EDITORIAL_ITEM_NOT_FOUND", "Editorial item was not found.");
  return {
    ...item,
    contentFamily: parseEditorialContentFamily(item.contentFamily),
    workflowStatus: parseEditorialWorkflowStatus(item.workflowStatus)
  };
}

async function loadCurrentRevision(tx: Transaction, item: LoadedItem) {
  if (!item.currentRevisionNumber) throw editorialError("REVISION_NOT_FOUND", "Editorial item does not have a current revision.");
  const revision = await tx.editorialRevision.findUnique({
    where: { editorialItemId_revisionNumber: { editorialItemId: item.id, revisionNumber: item.currentRevisionNumber } },
    select: { id: true, revisionNumber: true, contentScore: true, uniquenessScore: true }
  });
  if (!revision) throw editorialError("REVISION_NOT_FOUND", "Current revision was not found.");
  return revision;
}

async function assertCurrentRevision(tx: Transaction, item: LoadedItem, revisionId: string) {
  const revision = await loadCurrentRevision(tx, item);
  if (revision.id !== revisionId) throw editorialError("APPROVAL_REVISION_OUTDATED", "Operation must target the current revision.");
  return revision;
}

function assertExpectedVersion(item: LoadedItem, expectedVersion: number) {
  if (item.version !== expectedVersion) {
    throw editorialError("OPTIMISTIC_CONCURRENCY_CONFLICT", "Editorial item version does not match.", { retryable: true });
  }
}

async function updateItemVersion(
  tx: Transaction,
  item: LoadedItem,
  actorUserId: string,
  nextStatus: EditorialWorkflowStatus,
  extra: { currentRevisionNumber?: number; archivedAt?: Date } = {}
): Promise<LoadedItem> {
  const updated = await tx.editorialItem.updateMany({
    where: { id: item.id, version: item.version },
    data: {
      workflowStatus: toPrismaEditorialWorkflowStatus(nextStatus),
      version: { increment: 1 },
      updatedByUserId: actorUserId,
      currentRevisionNumber: extra.currentRevisionNumber ?? item.currentRevisionNumber,
      archivedAt: extra.archivedAt
    }
  });
  if (updated.count !== 1) {
    throw editorialError("OPTIMISTIC_CONCURRENCY_CONFLICT", "Editorial item changed during update.", { retryable: true });
  }
  return loadItem(tx, item.id);
}

function assertTransition(from: EditorialWorkflowStatus, to: EditorialWorkflowStatus, viaPublicationGate: boolean, allowNoop: boolean) {
  if (allowNoop && from === to) return;
  const decision = evaluateEditorialTransition({ from, to, viaPublicationGate });
  if (!decision.allowed) {
    throw editorialError("INVALID_WORKFLOW_TRANSITION", "Editorial workflow transition is not allowed.", { details: { from, to } });
  }
}

function assertExactStatus(status: EditorialWorkflowStatus, expected: EditorialWorkflowStatus, code: "APPROVAL_NOT_ALLOWED" | "PUBLICATION_NOT_ALLOWED") {
  if (status !== expected) throw editorialError(code, "Editorial item is not in the required status.", { details: { status, expected } });
}

function assertPublicationGate(input: PublicationGateInput, item: LoadedItem, revisionId: string): PublicationGateResult {
  if (input.contentFamily !== item.contentFamily || !input.currentRevisionMatchesApprovedRevision) {
    throw editorialError("PUBLICATION_GATE_BLOCKED", "Publication gate input does not match current editorial state.");
  }
  const result = evaluatePublicationGate(input);
  if (!result.allowed || result.blockingReasons.length > 0) {
    throw editorialError("PUBLICATION_GATE_BLOCKED", "Publication gate blocked the operation.", {
      details: { editorialItemId: item.id, revisionId, reasons: result.blockingReasons.join(",") }
    });
  }
  return result;
}

async function assertDueSchedule(tx: Transaction, editorialItemId: string, revisionId: string) {
  const publication = await tx.editorialPublication.findFirst({
    where: {
      editorialItemId,
      editorialRevisionId: revisionId,
      action: toPrismaEditorialPublicationAction("SCHEDULED"),
      scheduledAt: { lte: new Date() }
    },
    orderBy: { scheduledAt: "asc" },
    select: { id: true }
  });
  if (!publication) throw editorialError("SCHEDULE_DATE_INVALID", "Scheduled editorial item is not due.");
}

async function writeEditorialAudit(tx: Transaction, input: { actorUserId: string; action: string; entityId: string; metadata: AuditMetadata }) {
  try {
    await tx.auditLog.create({
      data: {
        actorId: input.actorUserId,
        action: input.action,
        entityType: "EditorialItem",
        entityId: input.entityId,
        metadata: input.metadata
      }
    });
  } catch (error) {
    throw editorialError("AUDIT_WRITE_FAILED", "Editorial audit write failed.", { cause: error });
  }
}

function baseMetadata(
  editorialItemId: string,
  revisionId: string,
  contentFamily: EditorialContentFamily,
  previousStatus: EditorialWorkflowStatus | null,
  nextStatus: EditorialWorkflowStatus
): AuditMetadata {
  return { editorialItemId, revisionId, contentFamily, previousStatus, nextStatus };
}

function gateMetadata(gate: PublicationGateResult): Prisma.InputJsonObject {
  return {
    effectiveIndexMode: gate.effectiveIndexMode,
    sitemapEligible: gate.sitemapEligible,
    publicationMode: gate.publicationMode,
    warnings: gate.warnings,
    blockingReasons: gate.blockingReasons
  };
}

function mutationResult(item: LoadedItem, revisionId: string | null): EditorialMutationResult {
  return {
    editorialItemId: item.id,
    revisionId,
    status: item.workflowStatus,
    version: item.version,
    currentRevisionNumber: item.currentRevisionNumber
  };
}

function publicationResult(
  item: LoadedItem,
  revisionId: string,
  publicationId: string,
  gate: PublicationGateResult,
  publishedAt: Date | null,
  scheduledAt: Date | null
): EditorialPublicationResult {
  return {
    ...mutationResult(item, revisionId),
    publicationId,
    effectiveIndexMode: gate.effectiveIndexMode,
    sitemapEligible: gate.sitemapEligible,
    publishedAt,
    scheduledAt
  };
}

function validateText(value: string, field: string) {
  if (!value.trim()) throw editorialError("INVALID_INPUT", `${field} cannot be empty.`);
}

function cleanOptional(value: string | null | undefined) {
  const clean = value?.trim();
  return clean ? clean : null;
}

function isPrismaConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code);
}

export const editorialPersistenceService = createEditorialPersistenceService();
