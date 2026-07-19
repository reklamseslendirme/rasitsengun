import { createHash } from "node:crypto";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import type { EditorialRevisionSource, EditorialWorkflowStatus } from "@/lib/editorial/workflow-contract";

export const editorialBackfillSourceModels = [
  "CityServiceLanding",
  "ServiceArea",
  "Article",
  "FAQ",
  "GlossaryTerm",
  "KnowledgeDocument"
] as const;

export type EditorialBackfillSourceModel = (typeof editorialBackfillSourceModels)[number];

export const editorialBackfillPlanActions = [
  "CREATE_ITEM_AND_REVISION",
  "SKIP_ALREADY_LINKED",
  "BLOCK_DUPLICATE_TARGET",
  "BLOCK_ORPHAN",
  "BLOCK_FAMILY_MISMATCH",
  "BLOCK_MISSING_REQUIRED_SOURCE",
  "MANUAL_REVIEW_REQUIRED",
  "ARCHIVED_NO_PUBLICATION",
  "PRIVATE_INTERNAL_NOTE"
] as const;

export type EditorialBackfillPlanAction = (typeof editorialBackfillPlanActions)[number];

export const editorialBackfillReviewDispositions = [
  "LEGACY_PUBLIC_REAPPROVAL_REQUIRED",
  "STANDARD_REVIEW_REQUIRED",
  "PRIVATE_REVIEW_REQUIRED",
  "NO_REVIEW_ARCHIVED",
  "BLOCKED"
] as const;

export type EditorialBackfillReviewDisposition = (typeof editorialBackfillReviewDispositions)[number];

export const editorialBackfillLegacyServingModes = [
  "PRESERVE_LEGACY_PUBLIC_UNTIL_REAPPROVED",
  "PRIVATE_ONLY",
  "ARCHIVED",
  "NOT_PUBLIC"
] as const;

export type EditorialBackfillLegacyServingMode = (typeof editorialBackfillLegacyServingModes)[number];

export type EditorialBackfillTargetKind =
  | "cityServiceLandingId"
  | "serviceAreaId"
  | "articleId"
  | "faqId"
  | "glossaryTermId"
  | "knowledgeDocumentId";

export type EditorialBackfillActorResolution =
  | "USE_EXISTING_ACTIVE_AUTHOR"
  | "REQUIRE_MANUAL_ACTOR_SELECTION"
  | "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL";

export type EditorialBackfillSourceRow = {
  sourceModel: EditorialBackfillSourceModel;
  rawPrimaryKey: string;
  updatedAt: Date | string | null;
  normalizedStatus: string;
  contentFingerprintMaterial: string;
  sourceMetadataFingerprintMaterial: string;
  proposedContentFamily: EditorialContentFamily;
  targetKind: EditorialBackfillTargetKind;
  publicCandidate: boolean;
  draftCandidate: boolean;
  archivedCandidate: boolean;
  existingTargetLink: boolean;
  duplicateTargetDetected: boolean;
  orphanDetected: boolean;
  familyMismatchDetected: boolean;
  missingRequiredSource: boolean;
  sourceRequirementsSatisfied: boolean;
  contentScore: number | null;
  uniquenessScore: number | null;
  authorPresent: boolean;
  proposedActorResolution: EditorialBackfillActorResolution;
  aiDraftCandidate?: boolean;
};

export type EditorialBackfillManifestEntry = {
  sourceModel: EditorialBackfillSourceModel;
  sourceIdentityFingerprint: string;
  sourceStateFingerprint: string;
  proposedContentFamily: EditorialContentFamily;
  targetKind: EditorialBackfillTargetKind;
  planAction: EditorialBackfillPlanAction;
  reviewDisposition: EditorialBackfillReviewDisposition;
  proposedInitialWorkflowStatus: EditorialWorkflowStatus;
  proposedRevisionSourceType: EditorialRevisionSource;
  publicVisibilityAllowed: boolean;
  legacyServingMode: EditorialBackfillLegacyServingMode;
  legalReapprovalRequired: boolean;
  sourceRequirementsSatisfied: boolean;
  contentScorePresent: boolean;
  uniquenessScorePresent: boolean;
  contentScore: number | null;
  uniquenessScore: number | null;
  duplicateTargetDetected: boolean;
  orphanDetected: boolean;
  familyMismatchDetected: boolean;
  authorPresent: boolean;
  proposedActorResolution: EditorialBackfillActorResolution;
  blockers: string[];
  warnings: string[];
  batchNumber: number | null;
  stableSequenceNumber: number;
};

export type EditorialBackfillManifestSummary = {
  bySourceModel: Record<EditorialBackfillSourceModel, number>;
  publicBySourceModel: Record<EditorialBackfillSourceModel, number>;
  planActions: Record<EditorialBackfillPlanAction, number>;
  reviewDispositions: Record<EditorialBackfillReviewDisposition, number>;
  initialWorkflowStatuses: Partial<Record<EditorialWorkflowStatus, number>>;
  contentFamilies: Partial<Record<EditorialContentFamily, number>>;
  safeCreateCandidates: number;
  reapprovalRequired: number;
  manualReview: number;
  duplicateBlockers: number;
  orphanBlockers: number;
  familyMismatchBlockers: number;
  missingSourceBlockers: number;
  privateInternalNotes: number;
  approvalRecordsProposed: 0;
  publicationRecordsProposed: 0;
};

export type EditorialBackfillManifest = {
  manifestVersion: "editorial-backfill-manifest-v1";
  generatedAt: string;
  environment: "staging";
  projectFingerprint: string;
  postgresMajor: number;
  appliedMigrationCount: number;
  sourceSnapshotFingerprint: string;
  manifestChecksum: string;
  totalLegacyCandidates: number;
  totalPublicCandidates: number;
  totalManifestEntries: number;
  batchSize: number;
  batchCount: number;
  plannerVersion: "editorial-backfill-planner-v1";
  editorialTablesExpectedEmpty: boolean;
  writeOperationsPerformed: 0;
  summary: EditorialBackfillManifestSummary;
  entries: EditorialBackfillManifestEntry[];
};

export type EditorialBackfillManifestInput = {
  generatedAt: Date;
  environment: "staging";
  projectFingerprint: string;
  postgresMajor: number;
  appliedMigrationCount: number;
  editorialTablesExpectedEmpty: boolean;
  rows: readonly EditorialBackfillSourceRow[];
  batchSize?: number;
};

const PUBLIC_CONTENT_FAMILIES = new Set<EditorialContentFamily>([
  "PROGRAMMATIC_LANDING",
  "SERVICE_AREA",
  "ARTICLE",
  "FAQ",
  "GLOSSARY_TERM",
  "PETITION_TEMPLATE",
  "DOCUMENT_TEMPLATE",
  "COURT_DECISION"
]);

export function createEditorialBackfillManifest(input: EditorialBackfillManifestInput): EditorialBackfillManifest {
  const batchSize = input.batchSize ?? 10;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 10) throw new Error("editorial_backfill_batch_size_invalid");

  const materialized = input.rows.map((row) => {
    const sourceIdentityFingerprint = createSourceIdentityFingerprint(row.sourceModel, row.rawPrimaryKey);
    const sourceStateFingerprint = createSourceStateFingerprint({
      sourceModel: row.sourceModel,
      rawPrimaryKey: row.rawPrimaryKey,
      normalizedStatus: row.normalizedStatus,
      normalizedUpdatedAt: normalizeUpdatedAt(row.updatedAt),
      normalizedContentHash: hashSecretMaterial("editorial-backfill-content-v1", row.contentFingerprintMaterial),
      normalizedSourceMetadataHash: hashSecretMaterial("editorial-backfill-source-metadata-v1", row.sourceMetadataFingerprintMaterial)
    });
    return { row, sourceIdentityFingerprint, sourceStateFingerprint };
  }).sort((left, right) => {
    const sourceOrder = sourceModelOrder(left.row.sourceModel) - sourceModelOrder(right.row.sourceModel);
    if (sourceOrder !== 0) return sourceOrder;
    return left.sourceIdentityFingerprint.localeCompare(right.sourceIdentityFingerprint);
  });

  const entriesWithoutBatch = materialized.map((item, index) => createManifestEntry(item.row, {
    sourceIdentityFingerprint: item.sourceIdentityFingerprint,
    sourceStateFingerprint: item.sourceStateFingerprint,
    stableSequenceNumber: index + 1
  }));
  const entries = assignBatches(entriesWithoutBatch, batchSize);
  const sourceSnapshotFingerprint = createSourceSnapshotFingerprint(entries);
  const batchCount = Math.max(0, ...entries.map((entry) => entry.batchNumber ?? 0));
  const manifestWithoutChecksum: EditorialBackfillManifest = {
    manifestVersion: "editorial-backfill-manifest-v1",
    generatedAt: input.generatedAt.toISOString(),
    environment: input.environment,
    projectFingerprint: input.projectFingerprint,
    postgresMajor: input.postgresMajor,
    appliedMigrationCount: input.appliedMigrationCount,
    sourceSnapshotFingerprint,
    manifestChecksum: "",
    totalLegacyCandidates: input.rows.length,
    totalPublicCandidates: input.rows.filter((row) => row.publicCandidate).length,
    totalManifestEntries: entries.length,
    batchSize,
    batchCount,
    plannerVersion: "editorial-backfill-planner-v1",
    editorialTablesExpectedEmpty: input.editorialTablesExpectedEmpty,
    writeOperationsPerformed: 0,
    summary: summarizeEntries(entries, input.rows),
    entries
  };
  return { ...manifestWithoutChecksum, manifestChecksum: calculateManifestChecksum(manifestWithoutChecksum) };
}

export function createSourceIdentityFingerprint(sourceModel: EditorialBackfillSourceModel, rawPrimaryKey: string) {
  return sha256(["editorial-backfill-v1", sourceModel, rawPrimaryKey]);
}

export function createSourceStateFingerprint(input: {
  sourceModel: EditorialBackfillSourceModel;
  rawPrimaryKey: string;
  normalizedStatus: string;
  normalizedUpdatedAt: string;
  normalizedContentHash: string;
  normalizedSourceMetadataHash: string;
}) {
  return sha256([
    "editorial-backfill-state-v1",
    input.sourceModel,
    input.rawPrimaryKey,
    input.normalizedStatus,
    input.normalizedUpdatedAt,
    input.normalizedContentHash,
    input.normalizedSourceMetadataHash
  ]);
}

export function calculateManifestChecksum(manifest: EditorialBackfillManifest) {
  const canonical = { ...manifest, generatedAt: "", manifestChecksum: "" };
  return createHash("sha256").update(stableStringify(canonical)).digest("hex");
}

export function stableStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  throw new Error("stable_stringify_unsupported_value");
}

export function validateManifestSanitization(manifest: EditorialBackfillManifest, forbiddenValues: readonly string[]) {
  const serialized = JSON.stringify(manifest);
  for (const forbiddenValue of forbiddenValues) {
    const normalized = forbiddenValue.trim();
    if (normalized.length === 0) continue;
    if (serialized.includes(normalized)) throw new Error(`manifest_contains_forbidden_value:${hashSecretMaterial("forbidden", normalized).slice(0, 12)}`);
  }
}

export function isBlockedPlanAction(action: EditorialBackfillPlanAction) {
  return action === "BLOCK_DUPLICATE_TARGET" || action === "BLOCK_ORPHAN" || action === "BLOCK_FAMILY_MISMATCH" || action === "BLOCK_MISSING_REQUIRED_SOURCE" || action === "MANUAL_REVIEW_REQUIRED";
}

function createManifestEntry(
  row: EditorialBackfillSourceRow,
  fingerprints: { sourceIdentityFingerprint: string; sourceStateFingerprint: string; stableSequenceNumber: number }
): EditorialBackfillManifestEntry {
  const blockers = blockersFor(row);
  const warnings = warningsFor(row, blockers);
  const planAction = actionFor(row, blockers);
  const publicFamily = PUBLIC_CONTENT_FAMILIES.has(row.proposedContentFamily);
  const publicVisibilityAllowed = publicFamily && planAction !== "PRIVATE_INTERNAL_NOTE" && planAction !== "ARCHIVED_NO_PUBLICATION";
  return {
    sourceModel: row.sourceModel,
    sourceIdentityFingerprint: fingerprints.sourceIdentityFingerprint,
    sourceStateFingerprint: fingerprints.sourceStateFingerprint,
    proposedContentFamily: row.proposedContentFamily,
    targetKind: row.targetKind,
    planAction,
    reviewDisposition: reviewDispositionFor(row, planAction),
    proposedInitialWorkflowStatus: initialStatusFor(row, planAction),
    proposedRevisionSourceType: "IMPORT",
    publicVisibilityAllowed,
    legacyServingMode: legacyServingModeFor(row, planAction),
    legalReapprovalRequired: row.publicCandidate && planAction === "CREATE_ITEM_AND_REVISION",
    sourceRequirementsSatisfied: row.sourceRequirementsSatisfied && blockers.every((blocker) => blocker !== "MISSING_REQUIRED_SOURCE"),
    contentScorePresent: typeof row.contentScore === "number",
    uniquenessScorePresent: typeof row.uniquenessScore === "number",
    contentScore: typeof row.contentScore === "number" ? row.contentScore : null,
    uniquenessScore: typeof row.uniquenessScore === "number" ? row.uniquenessScore : null,
    duplicateTargetDetected: row.duplicateTargetDetected,
    orphanDetected: row.orphanDetected,
    familyMismatchDetected: row.familyMismatchDetected,
    authorPresent: row.authorPresent,
    proposedActorResolution: row.proposedActorResolution,
    blockers,
    warnings,
    batchNumber: null,
    stableSequenceNumber: fingerprints.stableSequenceNumber
  };
}

function actionFor(row: EditorialBackfillSourceRow, blockers: readonly string[]): EditorialBackfillPlanAction {
  if (row.existingTargetLink) return "SKIP_ALREADY_LINKED";
  if (row.proposedContentFamily === "INTERNAL_NOTE") return "PRIVATE_INTERNAL_NOTE";
  if (row.archivedCandidate) return "ARCHIVED_NO_PUBLICATION";
  if (blockers.includes("DUPLICATE_TARGET")) return "BLOCK_DUPLICATE_TARGET";
  if (blockers.includes("ORPHAN_TARGET")) return "BLOCK_ORPHAN";
  if (blockers.includes("FAMILY_MISMATCH")) return "BLOCK_FAMILY_MISMATCH";
  if (blockers.includes("MISSING_REQUIRED_SOURCE")) return "BLOCK_MISSING_REQUIRED_SOURCE";
  if (blockers.length > 0) return "MANUAL_REVIEW_REQUIRED";
  return "CREATE_ITEM_AND_REVISION";
}

function reviewDispositionFor(row: EditorialBackfillSourceRow, action: EditorialBackfillPlanAction): EditorialBackfillReviewDisposition {
  if (isBlockedPlanAction(action)) return "BLOCKED";
  if (action === "ARCHIVED_NO_PUBLICATION") return "NO_REVIEW_ARCHIVED";
  if (action === "PRIVATE_INTERNAL_NOTE") return "PRIVATE_REVIEW_REQUIRED";
  if (row.publicCandidate) return "LEGACY_PUBLIC_REAPPROVAL_REQUIRED";
  return "STANDARD_REVIEW_REQUIRED";
}

function initialStatusFor(row: EditorialBackfillSourceRow, action: EditorialBackfillPlanAction): EditorialWorkflowStatus {
  if (action === "ARCHIVED_NO_PUBLICATION") return "ARCHIVED";
  if (row.publicCandidate || isBlockedPlanAction(action) || action === "SKIP_ALREADY_LINKED") return "IN_REVIEW";
  if (row.aiDraftCandidate) return "AI_DRAFT";
  return "IDEA";
}

function legacyServingModeFor(row: EditorialBackfillSourceRow, action: EditorialBackfillPlanAction): EditorialBackfillLegacyServingMode {
  if (row.publicCandidate) return "PRESERVE_LEGACY_PUBLIC_UNTIL_REAPPROVED";
  if (action === "PRIVATE_INTERNAL_NOTE") return "PRIVATE_ONLY";
  if (action === "ARCHIVED_NO_PUBLICATION") return "ARCHIVED";
  return "NOT_PUBLIC";
}

function blockersFor(row: EditorialBackfillSourceRow) {
  const blockers: string[] = [];
  if (row.duplicateTargetDetected) blockers.push("DUPLICATE_TARGET");
  if (row.orphanDetected) blockers.push("ORPHAN_TARGET");
  if (row.familyMismatchDetected) blockers.push("FAMILY_MISMATCH");
  if (row.missingRequiredSource || !row.sourceRequirementsSatisfied) blockers.push("MISSING_REQUIRED_SOURCE");
  return blockers;
}

function warningsFor(row: EditorialBackfillSourceRow, blockers: readonly string[]) {
  const warnings: string[] = [];
  if (row.publicCandidate) warnings.push("LEGAL_REAPPROVAL_REQUIRED");
  if (row.draftCandidate) warnings.push("LEGACY_DRAFT_SOURCE");
  if (row.archivedCandidate) warnings.push("LEGACY_ARCHIVED_SOURCE");
  if (!row.authorPresent) warnings.push("AUTHOR_SELECTION_REQUIRED");
  if (typeof row.contentScore !== "number") warnings.push("CONTENT_SCORE_MISSING");
  else if (row.contentScore < 70 && row.publicCandidate) warnings.push("QUALITY_GATE_REEVALUATION_REQUIRED");
  if (typeof row.uniquenessScore !== "number") warnings.push("UNIQUENESS_SCORE_MISSING");
  else if (row.uniquenessScore < 60 && row.publicCandidate) warnings.push("QUALITY_GATE_REEVALUATION_REQUIRED");
  if (blockers.length > 0) warnings.push("MANUAL_REVIEW_REQUIRED");
  return [...new Set(warnings)].sort();
}

function assignBatches(entries: readonly EditorialBackfillManifestEntry[], batchSize: number): EditorialBackfillManifestEntry[] {
  let writeCandidateIndex = 0;
  return entries.map((entry) => {
    if (entry.planAction !== "CREATE_ITEM_AND_REVISION") return entry;
    writeCandidateIndex += 1;
    return { ...entry, batchNumber: Math.ceil(writeCandidateIndex / batchSize) };
  });
}

function summarizeEntries(entries: readonly EditorialBackfillManifestEntry[], rows: readonly EditorialBackfillSourceRow[]): EditorialBackfillManifestSummary {
  return {
    bySourceModel: countSourceModels(entries),
    publicBySourceModel: countSourceModelsFromRows(rows.filter((row) => row.publicCandidate)),
    planActions: Object.fromEntries(editorialBackfillPlanActions.map((action) => [action, entries.filter((entry) => entry.planAction === action).length])) as Record<EditorialBackfillPlanAction, number>,
    reviewDispositions: Object.fromEntries(editorialBackfillReviewDispositions.map((disposition) => [disposition, entries.filter((entry) => entry.reviewDisposition === disposition).length])) as Record<EditorialBackfillReviewDisposition, number>,
    initialWorkflowStatuses: countBy(entries, (entry) => entry.proposedInitialWorkflowStatus),
    contentFamilies: countBy(entries, (entry) => entry.proposedContentFamily),
    safeCreateCandidates: entries.filter((entry) => entry.planAction === "CREATE_ITEM_AND_REVISION").length,
    reapprovalRequired: entries.filter((entry) => entry.reviewDisposition === "LEGACY_PUBLIC_REAPPROVAL_REQUIRED").length,
    manualReview: entries.filter((entry) => entry.planAction === "MANUAL_REVIEW_REQUIRED").length,
    duplicateBlockers: entries.filter((entry) => entry.planAction === "BLOCK_DUPLICATE_TARGET").length,
    orphanBlockers: entries.filter((entry) => entry.planAction === "BLOCK_ORPHAN").length,
    familyMismatchBlockers: entries.filter((entry) => entry.planAction === "BLOCK_FAMILY_MISMATCH").length,
    missingSourceBlockers: entries.filter((entry) => entry.planAction === "BLOCK_MISSING_REQUIRED_SOURCE").length,
    privateInternalNotes: entries.filter((entry) => entry.planAction === "PRIVATE_INTERNAL_NOTE").length,
    approvalRecordsProposed: 0,
    publicationRecordsProposed: 0
  };
}

function countSourceModels(entries: readonly EditorialBackfillManifestEntry[]) {
  return countSourceModelsFromRows(entries.map((entry) => ({ sourceModel: entry.sourceModel })));
}

function countSourceModelsFromRows(rows: readonly Pick<EditorialBackfillSourceRow, "sourceModel">[]) {
  const result = Object.fromEntries(editorialBackfillSourceModels.map((model) => [model, 0])) as Record<EditorialBackfillSourceModel, number>;
  for (const row of rows) result[row.sourceModel] += 1;
  return result;
}

function countBy<Key extends string>(entries: readonly EditorialBackfillManifestEntry[], select: (entry: EditorialBackfillManifestEntry) => Key): Partial<Record<Key, number>> {
  const result: Partial<Record<Key, number>> = {};
  for (const entry of entries) {
    const key = select(entry);
    result[key] = (result[key] ?? 0) + 1;
  }
  return result;
}

function createSourceSnapshotFingerprint(entries: readonly EditorialBackfillManifestEntry[]) {
  return sha256(entries.map((entry) => `${entry.sourceModel}:${entry.sourceIdentityFingerprint}:${entry.sourceStateFingerprint}:${entry.planAction}`));
}

function hashSecretMaterial(prefix: string, material: string) {
  return sha256([prefix, normalizeMaterial(material)]);
}

function sha256(parts: readonly string[]) {
  return createHash("sha256").update(parts.join("\u001f")).digest("hex");
}

function normalizeUpdatedAt(value: Date | string | null) {
  if (!value) return "";
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeMaterial(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function sourceModelOrder(sourceModel: EditorialBackfillSourceModel) {
  return editorialBackfillSourceModels.indexOf(sourceModel);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}
