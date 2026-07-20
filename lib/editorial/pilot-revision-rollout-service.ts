import "server-only";

import { createHash } from "node:crypto";
import { Prisma, Role } from "@prisma/client";
import {
  calculatePilotRevisionManifestChecksum,
  createPilotCurrentStateFingerprint,
  createPilotItemIdentityFingerprint,
  createPilotTargetIdentityFingerprint
} from "@/lib/editorial/pilot-revision-analysis";
import { isPilotRevisionRolloutError, pilotRevisionRolloutError } from "@/lib/editorial/pilot-revision-rollout-errors";
import {
  pilotRevisionRolloutPhase,
  pilotRevisionActorIdentityFingerprint,
  type PilotRevisionRolloutFailurePoint,
  type PilotRevisionRolloutClient,
  type PilotRevisionRolloutInput,
  type PilotRevisionRolloutResult
} from "@/lib/editorial/pilot-revision-rollout-types";
import type { PilotRevisionManifestCandidate } from "@/lib/editorial/pilot-revision-types";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";

const auditActionChangesRequested = "editorial.changes_requested";
const auditActionRevisionCreated = "editorial.revision_created";
const auditActionResubmitted = "editorial.resubmitted_for_review";
const rolloutOperation = "pilot_human_revision_rollout";
const allowedActorRoles = [Role.SUPER_ADMIN, Role.ADMIN, Role.LAWYER, Role.EDITOR] as const;
const forbiddenFlags = [
  "EDITORIAL_STAGING_BULK_REVISION_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
  "EDITORIAL_STAGING_LEGACY_CONTENT_UPDATE_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_PRODUCTION_REVISION_WRITE_APPROVED",
  "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"
] as const;

const rolloutTargetSelect = {
  contentFamily: true,
  cityServiceLandingId: true,
  serviceAreaId: true,
  articleId: true,
  faqId: true,
  glossaryTermId: true,
  knowledgeDocumentId: true,
  cityServiceLanding: { select: { id: true, isActive: true, indexMode: true } },
  serviceArea: { select: { id: true, isPublished: true } },
  article: { select: { id: true, isPublished: true } },
  faq: { select: { id: true, isPublished: true } },
  glossaryTerm: { select: { id: true, isPublished: true } },
  knowledgeDocument: { select: { id: true, isPublished: true, deletedAt: true } }
} as const satisfies Prisma.EditorialTargetLinkSelect;

const rolloutItemSelect = {
  id: true,
  version: true,
  contentFamily: true,
  workflowStatus: true,
  currentRevisionNumber: true,
  updatedAt: true,
  target: { select: rolloutTargetSelect },
  revisions: {
    orderBy: { revisionNumber: "asc" },
    select: {
      id: true,
      revisionNumber: true,
      sourceType: true,
      title: true,
      summary: true,
      content: true,
      structuredMetadata: true,
      contentHash: true,
      changeSummary: true,
      contentScore: true,
      uniquenessScore: true,
      createdByUserId: true,
      createdAt: true
    }
  },
  _count: { select: { approvals: true, publications: true } }
} as const satisfies Prisma.EditorialItemSelect;

type RolloutItem = Prisma.EditorialItemGetPayload<{ select: typeof rolloutItemSelect }>;
type RolloutTarget = Prisma.EditorialTargetLinkGetPayload<{ select: typeof rolloutTargetSelect }>;
type RolloutRevision = RolloutItem["revisions"][number];
type AuditMetadata = Record<string, string | number | boolean | null>;

export async function executePilotRevisionRollout(
  client: PilotRevisionRolloutClient,
  input: PilotRevisionRolloutInput
): Promise<PilotRevisionRolloutResult> {
  assertRolloutEnvironment(input);
  const primary = assertManifest(input);
  try {
    return await client.$transaction(
      (tx) => executeAtomicRollout(tx, input, primary),
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 60_000 }
    );
  } catch (error) {
    if (isPilotRevisionRolloutError(error)) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) {
      throw pilotRevisionRolloutError("EDITORIAL_CONFLICT", "Pilot editorial state changed during rollout.", { retryable: true });
    }
    throw pilotRevisionRolloutError("TRANSACTION_FAILED", "Pilot revision rollout transaction failed.", { cause: error });
  }
}

async function executeAtomicRollout(
  tx: Prisma.TransactionClient,
  input: PilotRevisionRolloutInput,
  primary: PilotRevisionManifestCandidate
): Promise<PilotRevisionRolloutResult> {
  const proposed = primary.proposedRevision;
  if (!proposed) throw pilotRevisionRolloutError("PRIMARY_PILOT_MISSING", "Primary revision payload is missing.");
  const item = await resolvePrimaryItem(tx, primary.itemIdentityFingerprint);
  const target = targetIdentity(item.target);
  if (target.fingerprint !== primary.targetIdentityFingerprint) throw stale("target_fingerprint_mismatch");
  const actor = await resolveActor(tx);
  const { structuredMetadata, expectedContentHash, payloadDigest, idempotencyDigest } = createPilotRolloutDigests(primary, input.expectedManifestChecksum);

  const replay = await findReplay(tx, item, primary, actor.id, idempotencyDigest, payloadDigest, expectedContentHash);
  if (replay) return replay;

  assertInitialState(item, primary);
  const revisionOne = revisionByNumber(item, 1);
  const revisionOneFingerprint = revisionFingerprint(revisionOne);
  const currentState = createPilotCurrentStateFingerprint({
    rawItemId: item.id,
    rawRevisionId: revisionOne.id,
    contentFamily: item.contentFamily as EditorialContentFamily,
    workflowStatus: String(item.workflowStatus),
    itemVersion: item.version,
    currentRevisionNumber: item.currentRevisionNumber,
    revisionNumber: revisionOne.revisionNumber,
    revisionSource: String(revisionOne.sourceType),
    contentHash: revisionOne.contentHash,
    updatedAt: item.updatedAt,
    approvalCount: item._count.approvals,
    publicationCount: item._count.publications,
    target: {
      rawTargetId: target.rawTargetId,
      targetType: target.targetType,
      targetFamily: item.contentFamily as EditorialContentFamily,
      targetExists: true,
      legacyServingActive: target.legacyServingActive,
      slugPresent: true,
      canonicalPresent: true,
      seoTitle: null,
      seoDescription: null,
      processSteps: [],
      requiredDocuments: [],
      faqs: [],
      localContext: [],
      examples: [],
      internalLinks: [],
      updatedAt: item.updatedAt
    }
  });
  if (currentState !== primary.currentStateFingerprint) throw stale("current_state_fingerprint_mismatch");

  failAt(input.failureInjection, "CHANGES_REQUEST_TRANSITION");
  const changesUpdate = await tx.editorialItem.updateMany({
    where: {
      id: item.id,
      version: primary.currentItemVersion,
      currentRevisionNumber: 1,
      workflowStatus: "IN_REVIEW"
    },
    data: {
      workflowStatus: "CHANGES_REQUESTED",
      version: { increment: 1 },
      updatedByUserId: actor.id
    }
  });
  if (changesUpdate.count !== 1) throw conflict("changes_request_transition_conflict");
  failAt(input.failureInjection, "CHANGES_REQUEST_AUDIT");
  await writeAudit(tx, actor.id, auditActionChangesRequested, item.id, auditMetadata({
    actionKind: "changes_request",
    actorRoleClass: String(actor.role),
    idempotencyDigest,
    payloadDigest,
    itemIdentityFingerprint: primary.itemIdentityFingerprint,
    targetIdentityFingerprint: primary.targetIdentityFingerprint,
    manifestChecksum: input.expectedManifestChecksum,
    previousStatus: "IN_REVIEW",
    newStatus: "CHANGES_REQUESTED",
    previousRevisionNumber: 1,
    newRevisionNumber: 1,
    scoreState: "PENDING_REMEASUREMENT"
  }));

  failAt(input.failureInjection, "REVISION_INSERT");
  const revisionTwo = await tx.editorialRevision.create({
    data: {
      editorialItemId: item.id,
      revisionNumber: 2,
      sourceType: "HUMAN",
      title: proposed.title,
      summary: proposed.summary,
      content: proposed.content,
      structuredMetadata,
      contentHash: expectedContentHash,
      changeSummary: proposed.changeSummary,
      contentScore: null,
      uniquenessScore: null,
      createdByUserId: actor.id
    },
    select: { id: true }
  });
  failAt(input.failureInjection, "CURRENT_REVISION_UPDATE");
  failAt(input.failureInjection, "RESUBMIT_TRANSITION");
  const finalUpdate = await tx.editorialItem.updateMany({
    where: {
      id: item.id,
      version: primary.currentItemVersion + 1,
      currentRevisionNumber: 1,
      workflowStatus: "CHANGES_REQUESTED"
    },
    data: {
      workflowStatus: "IN_REVIEW",
      currentRevisionNumber: 2,
      version: { increment: 1 },
      updatedByUserId: actor.id
    }
  });
  if (finalUpdate.count !== 1) throw conflict("resubmit_transition_conflict");
  await writeAudit(tx, actor.id, auditActionRevisionCreated, item.id, auditMetadata({
    actionKind: "human_revision",
    actorRoleClass: String(actor.role),
    idempotencyDigest,
    payloadDigest,
    itemIdentityFingerprint: primary.itemIdentityFingerprint,
    targetIdentityFingerprint: primary.targetIdentityFingerprint,
    revisionIdentityFingerprint: fingerprint(revisionTwo.id),
    manifestChecksum: input.expectedManifestChecksum,
    previousStatus: "CHANGES_REQUESTED",
    newStatus: "IN_REVIEW",
    previousRevisionNumber: 1,
    newRevisionNumber: 2,
    revisionSource: "HUMAN",
    scoreState: "PENDING_REMEASUREMENT"
  }));
  failAt(input.failureInjection, "FINAL_AUDIT");
  await writeAudit(tx, actor.id, auditActionResubmitted, item.id, auditMetadata({
    actionKind: "resubmit",
    actorRoleClass: String(actor.role),
    idempotencyDigest,
    payloadDigest,
    itemIdentityFingerprint: primary.itemIdentityFingerprint,
    targetIdentityFingerprint: primary.targetIdentityFingerprint,
    manifestChecksum: input.expectedManifestChecksum,
    previousStatus: "CHANGES_REQUESTED",
    newStatus: "IN_REVIEW",
    previousRevisionNumber: 1,
    newRevisionNumber: 2,
    revisionSource: "HUMAN",
    scoreState: "PENDING_REMEASUREMENT"
  }));
  failAt(input.failureInjection, "FINAL_INVARIANT");

  const final = await tx.editorialItem.findUnique({ where: { id: item.id }, select: rolloutItemSelect });
  if (!final) throw invariant("final_item_missing");
  assertFinalState(final, primary, expectedContentHash, revisionOneFingerprint, actor.id);
  return result(primary, actor.id, final.version, "APPLIED");
}

export function createPilotRolloutDigests(primary: PilotRevisionManifestCandidate, manifestChecksum: string) {
  const proposed = primary.proposedRevision;
  if (!proposed) throw pilotRevisionRolloutError("PRIMARY_PILOT_MISSING", "Primary revision payload is missing.");
  const structuredMetadata = toInputJsonObject(proposed.structuredMetadata);
  const expectedContentHash = revisionContentHash({
    title: proposed.title,
    summary: proposed.summary,
    content: proposed.content,
    structuredMetadata
  });
  const payloadDigest = digest(stableStringify({
    manifestChecksum,
    itemIdentityFingerprint: primary.itemIdentityFingerprint,
    targetIdentityFingerprint: primary.targetIdentityFingerprint,
    proposedRevisionNumber: proposed.proposedRevisionNumber,
    proposedRevisionSource: proposed.proposedRevisionSource,
    proposedFinalStatus: proposed.proposedFinalStatus,
    titleDigest: digest(proposed.title),
    summaryDigest: digest(proposed.summary),
    contentDigest: digest(proposed.content),
    metadataDigest: digest(stableStringify(structuredMetadata)),
    changeSummaryDigest: digest(proposed.changeSummary)
  }));
  const idempotencyDigest = digest([
    pilotRevisionRolloutPhase,
    manifestChecksum,
    primary.itemIdentityFingerprint,
    String(primary.currentRevisionNumber),
    String(proposed.proposedRevisionNumber)
  ].join("\u001f"));
  return { structuredMetadata, expectedContentHash, payloadDigest, idempotencyDigest };
}

async function findReplay(
  tx: Prisma.TransactionClient,
  item: RolloutItem,
  primary: PilotRevisionManifestCandidate,
  actorId: string,
  idempotencyDigest: string,
  payloadDigest: string,
  expectedContentHash: string
): Promise<PilotRevisionRolloutResult | null> {
  const auditRows = await tx.auditLog.findMany({
    where: { entityType: "EditorialItem", entityId: item.id, action: auditActionRevisionCreated },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { metadata: true }
  });
  let matchingScope = false;
  for (const row of auditRows) {
    const metadata = jsonRecord(row.metadata);
    if (metadata.idempotencyDigest !== idempotencyDigest) continue;
    matchingScope = true;
    if (metadata.payloadDigest !== payloadDigest) throw pilotRevisionRolloutError("IDEMPOTENCY_CONFLICT", "Pilot rollout scope was used with a different payload.");
  }
  if (!matchingScope) {
    if (item.currentRevisionNumber === 2 || item.revisions.some((revision) => revision.revisionNumber === 2)) throw stale("unexpected_revision_two_without_idempotency_record");
    return null;
  }
  const expectedVersion = primary.currentItemVersion + 2;
  const revisionTwo = revisionByNumber(item, 2);
  if (
    item.workflowStatus !== "IN_REVIEW"
    || item.currentRevisionNumber !== 2
    || item.version !== expectedVersion
    || revisionTwo.sourceType !== "HUMAN"
    || revisionTwo.contentHash !== expectedContentHash
    || revisionTwo.contentScore !== null
    || revisionTwo.uniquenessScore !== null
    || revisionTwo.createdByUserId !== actorId
    || qualityEvaluationState(revisionTwo.structuredMetadata) !== "PENDING_REMEASUREMENT"
    || item._count.approvals !== 0
    || item._count.publications !== 0
    || item.revisions.some((revision) => revision.revisionNumber > 2)
  ) throw stale("already_applied_state_mismatch");
  return result(primary, actorId, item.version, "ALREADY_APPLIED");
}

function assertInitialState(item: RolloutItem, primary: PilotRevisionManifestCandidate) {
  const revisionOne = revisionByNumber(item, 1);
  if (
    item.workflowStatus !== "IN_REVIEW"
    || item.currentRevisionNumber !== 1
    || item.version !== primary.currentItemVersion
    || revisionOne.sourceType !== "IMPORT"
    || revisionOne.contentHash !== primary.currentRevisionHash
    || item.revisions.some((revision) => revision.revisionNumber === 2)
    || item._count.approvals !== 0
    || item._count.publications !== 0
  ) throw stale("primary_initial_state_mismatch");
}

function assertFinalState(
  item: RolloutItem,
  primary: PilotRevisionManifestCandidate,
  expectedContentHash: string,
  revisionOneFingerprint: string,
  actorId: string
) {
  const revisionOne = revisionByNumber(item, 1);
  const revisionTwo = revisionByNumber(item, 2);
  if (
    item.workflowStatus !== "IN_REVIEW"
    || item.currentRevisionNumber !== 2
    || item.version !== primary.currentItemVersion + 2
    || item.revisions.length !== 2
    || revisionOneFingerprint !== revisionFingerprint(revisionOne)
    || revisionOne.sourceType !== "IMPORT"
    || revisionTwo.sourceType !== "HUMAN"
    || revisionTwo.contentHash !== expectedContentHash
    || revisionTwo.contentScore !== null
    || revisionTwo.uniquenessScore !== null
    || revisionTwo.createdByUserId !== actorId
    || qualityEvaluationState(revisionTwo.structuredMetadata) !== "PENDING_REMEASUREMENT"
    || item._count.approvals !== 0
    || item._count.publications !== 0
  ) throw invariant("pilot_final_state_mismatch");
}

async function resolvePrimaryItem(tx: Prisma.TransactionClient, itemIdentityFingerprint: string) {
  const rows = await tx.editorialItem.findMany({ orderBy: { id: "asc" }, select: rolloutItemSelect });
  const matches = rows.filter((row) => createPilotItemIdentityFingerprint(row.id) === itemIdentityFingerprint);
  if (matches.length !== 1) throw stale("primary_item_resolution_mismatch");
  return matches[0];
}

async function resolveActor(tx: Prisma.TransactionClient) {
  const users = await tx.user.findMany({
    where: { isActive: true, role: { in: [...allowedActorRoles] } },
    orderBy: { id: "asc" },
    select: { id: true, role: true, email: true }
  });
  const matches = users.filter((user) => fingerprint(user.email.trim().toLowerCase()) === pilotRevisionActorIdentityFingerprint);
  if (matches.length === 0) throw pilotRevisionRolloutError("ACTOR_NOT_FOUND", "Pinned active authorized HUMAN actor is unavailable.");
  if (matches.length > 1) throw pilotRevisionRolloutError("ACTOR_AMBIGUOUS", "Pinned HUMAN actor resolution is ambiguous.");
  return matches[0];
}

function targetIdentity(target: RolloutTarget | null) {
  if (!target) throw stale("target_link_missing");
  if (target.cityServiceLanding) return targetResult("CityServiceLanding", target.cityServiceLanding.id, target.cityServiceLanding.isActive && String(target.cityServiceLanding.indexMode) === "INDEX");
  if (target.serviceArea) return targetResult("ServiceArea", target.serviceArea.id, target.serviceArea.isPublished);
  if (target.article) return targetResult("Article", target.article.id, target.article.isPublished);
  if (target.faq) return targetResult("FAQ", target.faq.id, target.faq.isPublished);
  if (target.glossaryTerm) return targetResult("GlossaryTerm", target.glossaryTerm.id, target.glossaryTerm.isPublished);
  if (target.knowledgeDocument) return targetResult("KnowledgeDocument", target.knowledgeDocument.id, target.knowledgeDocument.isPublished && target.knowledgeDocument.deletedAt === null);
  throw stale("target_relation_missing");
}

function targetResult(targetType: string, rawTargetId: string, legacyServingActive: boolean) {
  return {
    targetType,
    rawTargetId,
    legacyServingActive,
    fingerprint: createPilotTargetIdentityFingerprint(targetType, rawTargetId)
  };
}

function assertManifest(input: PilotRevisionRolloutInput) {
  if (input.manifestByteSize !== input.expectedManifestByteSize) throw manifestMismatch("manifest_byte_size_mismatch");
  if (input.manifest.manifestChecksum !== input.expectedManifestChecksum) throw manifestMismatch("manifest_checksum_field_mismatch");
  if (calculatePilotRevisionManifestChecksum(input.manifest) !== input.expectedManifestChecksum) throw manifestMismatch("manifest_canonical_checksum_mismatch");
  if (input.manifest.candidateCount !== 5) throw manifestMismatch("manifest_candidate_count_mismatch");
  const primary = input.manifest.candidates.filter((candidate) => candidate.selectionDisposition === "PRIMARY_PILOT");
  if (primary.length !== 1) throw pilotRevisionRolloutError("PRIMARY_PILOT_MISSING", "Exact primary pilot is missing.");
  const candidate = primary[0];
  const proposed = candidate.proposedRevision;
  if (!proposed) throw pilotRevisionRolloutError("PRIMARY_PILOT_MISSING", "Exact primary revision payload is missing.");
  if (
    candidate.currentRevisionNumber !== 1
    || proposed.proposedRevisionNumber !== 2
    || proposed.proposedRevisionSource !== "HUMAN"
    || proposed.proposedFinalStatus !== "IN_REVIEW"
    || proposed.contentScore !== null
    || proposed.uniquenessScore !== null
    || proposed.qualityEvaluation !== "PENDING_REMEASUREMENT"
    || candidate.sourceAdequacy !== "SUFFICIENT"
  ) throw manifestMismatch("manifest_primary_contract_mismatch");
  return candidate;
}

function assertRolloutEnvironment(input: PilotRevisionRolloutInput) {
  const env = input.environment ?? process.env;
  const databaseUrl = input.databaseUrl ?? env.DATABASE_URL ?? "";
  if (env.EDITORIAL_REVISION_MUTATIONS_ENABLED !== "true") throw pilotRevisionRolloutError("FEATURE_DISABLED", "Editorial revision feature gate is required.");
  for (const flag of forbiddenFlags) if (env[flag] === "true") throw pilotRevisionRolloutError("FORBIDDEN_APPROVAL_PRESENT", "A forbidden rollout approval is present.", { details: { flag } });
  if (env.NODE_ENV === "production" || env.APP_ENV === "production" || /(?:^|[._-])(prod|production|live)(?:[._-]|$)/i.test(databaseUrl)) {
    throw pilotRevisionRolloutError("PRODUCTION_TARGET_REJECTED", "Production target is rejected.");
  }
  if (input.target === "STAGING") {
    if (env.EDITORIAL_STAGING_PILOT_REVISION_WRITE_APPROVED !== "true") throw pilotRevisionRolloutError("STAGING_WRITE_APPROVAL_REQUIRED", "Exact staging pilot write approval is required.");
    if (env.APP_ENV !== "staging" || !databaseUrl.toLowerCase().includes("supabase")) throw pilotRevisionRolloutError("TARGET_ENVIRONMENT_MISMATCH", "Staging target contract is not satisfied.");
    return;
  }
  if (env.EDITORIAL_DISPOSABLE_PILOT_REVISION_APPROVED !== "true") throw pilotRevisionRolloutError("DISPOSABLE_APPROVAL_REQUIRED", "Disposable pilot rollout approval is required.");
  const parsed = safeUrl(databaseUrl);
  if (env.APP_ENV === "staging" || !parsed || !["127.0.0.1", "localhost", "::1"].includes(parsed.hostname)) {
    throw pilotRevisionRolloutError("TARGET_ENVIRONMENT_MISMATCH", "Disposable target must be local.");
  }
}

async function writeAudit(tx: Prisma.TransactionClient, actorId: string, action: string, itemId: string, metadata: AuditMetadata) {
  try {
    await tx.auditLog.create({ data: { actorId, action, entityType: "EditorialItem", entityId: itemId, metadata } });
  } catch (error) {
    throw pilotRevisionRolloutError("AUDIT_WRITE_FAILED", "Pilot revision audit write failed.", { cause: error });
  }
}

function auditMetadata(metadata: AuditMetadata) {
  return { operation: rolloutOperation, phase: pilotRevisionRolloutPhase, ...metadata };
}

function result(
  primary: PilotRevisionManifestCandidate,
  actorId: string,
  finalItemVersion: number,
  status: PilotRevisionRolloutResult["status"]
): PilotRevisionRolloutResult {
  return {
    status,
    itemIdentityFingerprint: primary.itemIdentityFingerprint,
    targetIdentityFingerprint: primary.targetIdentityFingerprint,
    actorIdentityFingerprint: pilotRevisionActorIdentityFingerprint,
    finalWorkflowStatus: "IN_REVIEW",
    finalItemVersion,
    currentRevisionNumber: 2,
    revisionSource: "HUMAN",
    contentScore: null,
    uniquenessScore: null,
    qualityEvaluation: "PENDING_REMEASUREMENT",
    auditDelta: status === "APPLIED" ? 3 : 0,
    createdRevisionCount: status === "APPLIED" ? 1 : 0,
    alreadyAppliedCount: status === "ALREADY_APPLIED" ? 1 : 0
  };
}

function revisionByNumber(item: RolloutItem, revisionNumber: number) {
  const revision = item.revisions.find((entry) => entry.revisionNumber === revisionNumber);
  if (!revision) throw stale(`revision_${revisionNumber}_missing`);
  return revision;
}

function revisionFingerprint(revision: RolloutRevision) {
  return digest(stableStringify({
    revisionNumber: revision.revisionNumber,
    sourceType: String(revision.sourceType),
    title: revision.title,
    summary: revision.summary,
    content: revision.content,
    structuredMetadata: revision.structuredMetadata,
    contentHash: revision.contentHash,
    changeSummary: revision.changeSummary,
    contentScore: revision.contentScore,
    uniquenessScore: revision.uniquenessScore,
    createdByUserId: revision.createdByUserId,
    createdAt: revision.createdAt.toISOString()
  }));
}

function revisionContentHash(input: { title: string; summary: string | null; content: string; structuredMetadata: Prisma.InputJsonObject }) {
  return digest(stableStringify(input));
}

function qualityEvaluationState(value: Prisma.JsonValue | null) {
  const record = jsonRecord(value);
  if (record.qualityEvaluation === "PENDING_REMEASUREMENT") return "PENDING_REMEASUREMENT";
  return record.scoreState === "PENDING_REMEASUREMENT" ? "PENDING_REMEASUREMENT" : null;
}

function jsonRecord(value: Prisma.JsonValue | null): Prisma.JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value;
}

function toInputJsonObject(value: Record<string, unknown>): Prisma.InputJsonObject {
  const entries: Array<[string, Prisma.InputJsonValue | null]> = [];
  for (const [key, entry] of Object.entries(value)) {
    if (["__proto__", "constructor", "prototype"].includes(key) || entry === undefined) continue;
    entries.push([key, toInputJsonValue(entry)]);
  }
  return Object.fromEntries(entries);
}

function toInputJsonValue(value: unknown): Prisma.InputJsonValue | null {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(toInputJsonValue);
  if (typeof value === "object") return toInputJsonObject(Object.fromEntries(Object.entries(value)));
  throw manifestMismatch("manifest_json_value_invalid");
}

function stableStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
  }
  throw manifestMismatch("manifest_canonical_value_invalid");
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function fingerprint(value: string) {
  return digest(value).slice(0, 16);
}

function safeUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function failAt(actual: PilotRevisionRolloutFailurePoint | undefined, expected: PilotRevisionRolloutFailurePoint) {
  if (actual === expected) throw pilotRevisionRolloutError("INJECTED_FAILURE", "Disposable failure injection triggered.", { details: { point: expected } });
}

function stale(reason: string) {
  return pilotRevisionRolloutError("PILOT_MANIFEST_STALE", "Pilot manifest no longer matches the exact current state.", { details: { reason } });
}

function conflict(reason: string) {
  return pilotRevisionRolloutError("EDITORIAL_CONFLICT", "Pilot editorial state changed during atomic rollout.", { retryable: true, details: { reason } });
}

function invariant(reason: string) {
  return pilotRevisionRolloutError("FINAL_INVARIANT_FAILED", "Pilot rollout final invariant failed.", { details: { reason } });
}

function manifestMismatch(reason: string) {
  return pilotRevisionRolloutError("MANIFEST_MISMATCH", "Pilot manifest contract mismatch.", { details: { reason } });
}
