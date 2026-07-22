import type {
  EditorialApprovalDecision,
  EditorialContentFamily as PrismaEditorialContentFamily,
  EditorialPublicationAction,
  EditorialRevisionSourceType,
  EditorialWorkflowStatus,
  Prisma,
  PrismaClient
} from "@prisma/client";
import type { PublicationBlockingReason, PublicationGateResult } from "@/lib/editorial/publication-gate";

export const reviewCenterPageSizes = [20, 40, 60] as const;
export const reviewCenterSortFields = ["updatedAt", "createdAt", "contentScore", "uniquenessScore", "contentFamily", "workflowStatus"] as const;
export const reviewCenterSortDirections = ["asc", "desc"] as const;
export const reviewCenterQualityBands = ["highest", "strong", "threshold", "needs_improvement", "unmeasured"] as const;
export const reviewCenterUpdatedRanges = ["all", "7d", "30d", "90d"] as const;

export type ReviewCenterPageSize = (typeof reviewCenterPageSizes)[number];
export type ReviewCenterSortField = (typeof reviewCenterSortFields)[number];
export type ReviewCenterSortDirection = (typeof reviewCenterSortDirections)[number];
export type ReviewCenterQualityBand = (typeof reviewCenterQualityBands)[number];
export type ReviewCenterUpdatedRange = (typeof reviewCenterUpdatedRanges)[number];
export type ReviewCenterReadRole = "SUPER_ADMIN" | "ADMIN" | "LAWYER" | "EDITOR";

export type ReviewCenterFilters = {
  page: number;
  pageSize: ReviewCenterPageSize;
  workflowStatus?: EditorialWorkflowStatus;
  contentFamily?: PrismaEditorialContentFamily;
  revisionSource?: EditorialRevisionSourceType;
  legalReapprovalRequired?: boolean;
  contentScoreBand?: ReviewCenterQualityBand;
  uniquenessScoreBand?: ReviewCenterQualityBand;
  missingContentScore?: boolean;
  missingUniquenessScore?: boolean;
  missingSource?: boolean;
  publicationGate?: "ready" | "blocked";
  legacyServing?: "active" | "inactive";
  updatedRange: ReviewCenterUpdatedRange;
  search?: string;
  sort: ReviewCenterSortField;
  direction: ReviewCenterSortDirection;
};

export type ReviewCenterSummary = {
  totalItems: number;
  pendingReview: number;
  changesRequested: number;
  approved: number;
  publicationReady: number;
  published: number;
  sourceMissing: number;
  needsQualityImprovement: number;
  legalReapprovalRequired: number;
  byFamily: Record<string, number>;
  byStatus: Record<string, number>;
  byQualityBand: Record<ReviewCenterQualityBand, number>;
  byUniquenessBand: Record<ReviewCenterQualityBand, number>;
};

export type ReviewCenterGateChecklist = {
  currentRevision: boolean;
  contentScore: boolean;
  uniquenessScore: boolean;
  sourceRequirements: boolean;
  legalRisk: boolean;
  technicalSeo: boolean;
  canonical: boolean;
  schema: boolean;
  slug: boolean;
  internalLinks: boolean;
  publicVisibility: boolean;
  legalApproval: boolean;
  publicationCondition: boolean;
};

export type ReviewCenterGateView = {
  result: PublicationGateResult;
  checklist: ReviewCenterGateChecklist;
  labels: string[];
  blockingReasons: PublicationBlockingReason[];
  qualitySuitable: boolean;
  legalApprovalPending: boolean;
  technicalMissing: boolean;
  publishReady: boolean;
};

export type ReviewCenterListItem = {
  editorialItemId: string;
  version: number;
  title: string;
  summary: string | null;
  contentFamily: PrismaEditorialContentFamily;
  familyLabel: string;
  workflowStatus: EditorialWorkflowStatus;
  workflowStatusLabel: string;
  revisionNumber: number | null;
  revisionSource: EditorialRevisionSourceType | null;
  contentScore: number | null;
  uniquenessScore: number | null;
  contentQualityBand: ReviewCenterQualityBand;
  uniquenessQualityBand: ReviewCenterQualityBand;
  contentQualityLabel: string;
  uniquenessQualityLabel: string;
  legalReapprovalRequired: boolean;
  sourceMissing: boolean;
  sourceStatusLabel: string;
  legalRiskLabel: string;
  lawyerChecklistCount: number;
  cityServiceLabel: string | null;
  publicationGate: ReviewCenterGateView;
  legacyServingActive: boolean;
  publicHref: string | null;
  updatedAt: Date;
  createdAt: Date;
};

export type ReviewCenterListResult = {
  items: ReviewCenterListItem[];
  total: number;
  page: number;
  pageSize: ReviewCenterPageSize;
  pageCount: number;
  activeFilterCount: number;
  filters: ReviewCenterFilters;
  queryCount: number;
};

export type ReviewCenterHistoryEntry = {
  kind: "REVISION" | "APPROVAL" | "PUBLICATION" | "AUDIT";
  label: string;
  description: string;
  createdAt: Date;
  decision?: EditorialApprovalDecision;
  action?: EditorialPublicationAction;
};

export type ReviewCenterDetail = ReviewCenterListItem & {
  content: string;
  structuredMetadata: Prisma.JsonValue | null;
  changeSummary: string | null;
  contentHash: string;
  approvalCount: number;
  publicationCount: number;
  revisions: Array<{
    revisionNumber: number;
    sourceType: EditorialRevisionSourceType;
    title: string;
    changeSummary: string | null;
    contentScore: number | null;
    uniquenessScore: number | null;
    createdAt: Date;
  }>;
  approvals: Array<{
    decision: EditorialApprovalDecision;
    reason: string | null;
    createdAt: Date;
    reviewerLabel: string;
  }>;
  publications: Array<{
    action: EditorialPublicationAction;
    scheduledAt: Date | null;
    publishedAt: Date | null;
    createdAt: Date;
    performerLabel: string;
  }>;
  auditHistory: ReviewCenterHistoryEntry[];
  targetState: "LINKED" | "TARGET_MISSING";
  sourceSummary: {
    required: boolean;
    satisfied: boolean;
    sourceCount: number;
    sourceTypeSummary: string;
    legalRiskLabel: string;
  };
  technicalSeo: {
    slugReady: boolean;
    canonicalReady: boolean;
    schemaReady: boolean;
    internalLinksReady: boolean;
    sitemapIndexLegacyReady: boolean;
    canonicalPublicationReady: boolean;
  };
};

export type ReviewCenterClient = Pick<PrismaClient, "editorialItem" | "editorialApproval" | "editorialPublication" | "auditLog">;
