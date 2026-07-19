import type { Prisma } from "@prisma/client";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import type {
  EditorialBackfillManifest,
  EditorialBackfillManifestEntry,
  EditorialBackfillSourceModel,
  EditorialBackfillSourceRow
} from "@/lib/editorial/backfill-manifest";
import type { EditorialTargetIdentity } from "@/lib/editorial/persistence-types";
import type { EditorialWorkflowStatus } from "@/lib/editorial/workflow-contract";

export type EditorialBackfillExecutorMode = "PLAN" | "APPLY";
export type EditorialBackfillExecutorTarget = "DISPOSABLE" | "STAGING";
export type EditorialBackfillEntryOutcome = "CREATED" | "ALREADY_APPLIED";

export type EditorialBackfillResolvedSource = EditorialBackfillSourceRow & {
  target: EditorialTargetIdentity;
  snapshot: {
    title: string;
    summary: string | null;
    content: string;
    structuredMetadata: Prisma.InputJsonObject;
    contentHash: string;
  };
};

export type EditorialBackfillSourceInventory = {
  rows: EditorialBackfillResolvedSource[];
  sourceSnapshotFingerprint: string;
  publicCandidates: number;
  legacyFingerprint: string;
  publicServingFingerprint: string;
};

export type EditorialBackfillExecutorInput = {
  manifest: EditorialBackfillManifest;
  expectedManifestChecksum: string;
  expectedSourceSnapshotFingerprint: string;
  mode: EditorialBackfillExecutorMode;
  target?: EditorialBackfillExecutorTarget;
  batchNumbers?: readonly number[];
  failAfterCreatesInBatch?: number;
  failAuditForBatch?: number;
};

export type EditorialBackfillBatchResult = {
  batchNumber: number;
  entryCount: number;
  createdCount: number;
  alreadyAppliedCount: number;
  blockedCount: number;
  transactionCommitted: boolean;
  cumulativeItemCount: number;
  cumulativeRevisionCount: number;
  cumulativeTargetLinkCount: number;
};

export type EditorialBackfillExecutorResult = {
  manifestChecksum: string;
  sourceSnapshotFingerprint: string;
  batchSize: number;
  batchCount: number;
  totalEntries: number;
  createdCount: number;
  alreadyAppliedCount: number;
  blockedCount: number;
  batches: EditorialBackfillBatchResult[];
  finalCounts: EditorialBackfillEditorialCounts;
  legacyBefore: EditorialBackfillLegacySnapshot;
  legacyAfter: EditorialBackfillLegacySnapshot;
};

export type EditorialBackfillEditorialCounts = {
  editorialItems: number;
  editorialRevisions: number;
  editorialTargetLinks: number;
  editorialApprovals: number;
  editorialPublications: number;
  backfillAuditEvents: number;
  statusDistribution: Partial<Record<EditorialWorkflowStatus, number>>;
  revisionSourceDistribution: Partial<Record<"IMPORT" | "HUMAN" | "AI" | "SYSTEM", number>>;
  familyDistribution: Partial<Record<EditorialContentFamily, number>>;
};

export type EditorialBackfillLegacySnapshot = {
  rowCounts: Record<EditorialBackfillSourceModel | "ContentDraft" | "User", number>;
  legacyFingerprint: string;
  publicServingFingerprint: string;
  auditLogCount: number;
};

export type EditorialBackfillResolvedEntry = {
  entry: EditorialBackfillManifestEntry;
  source: EditorialBackfillResolvedSource;
};
