import type { Prisma } from "@prisma/client";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import type { PublicationGateInput, PublicationGateResult } from "@/lib/editorial/publication-gate";
import type { EditorialRevisionSource, EditorialWorkflowStatus } from "@/lib/editorial/workflow-contract";

export type EditorialJson = Prisma.InputJsonValue;

export type EditorialTargetIdentity =
  | { contentFamily: "PROGRAMMATIC_LANDING"; cityServiceLandingId: string }
  | { contentFamily: "SERVICE_AREA"; serviceAreaId: string }
  | { contentFamily: "ARTICLE"; articleId: string }
  | { contentFamily: "FAQ"; faqId: string }
  | { contentFamily: "GLOSSARY_TERM"; glossaryTermId: string }
  | { contentFamily: "PETITION_TEMPLATE"; knowledgeDocumentId: string }
  | { contentFamily: "DOCUMENT_TEMPLATE"; knowledgeDocumentId: string }
  | { contentFamily: "COURT_DECISION"; knowledgeDocumentId: string }
  | { contentFamily: "KNOWLEDGE_DOCUMENT"; knowledgeDocumentId: string }
  | { contentFamily: "INTERNAL_NOTE"; knowledgeDocumentId: string };

export type EditorialRevisionSnapshotInput = {
  sourceType: EditorialRevisionSource;
  title: string;
  summary?: string | null;
  content: string;
  structuredMetadata?: EditorialJson | null;
  contentHash: string;
  contentScore?: number | null;
  uniquenessScore?: number | null;
  changeSummary?: string | null;
};

export type CreateEditorialItemInput = EditorialRevisionSnapshotInput & {
  contentFamily: EditorialContentFamily;
  target: EditorialTargetIdentity;
  initialStatus: EditorialWorkflowStatus;
  actorUserId: string;
  publicVisibilityAllowed: boolean;
  expectedTargetFamily: EditorialContentFamily;
};

export type AppendEditorialRevisionInput = EditorialRevisionSnapshotInput & {
  editorialItemId: string;
  expectedItemVersion: number;
  expectedCurrentRevisionNumber: number;
  actorUserId: string;
  requestedNextStatus?: EditorialWorkflowStatus;
};

export type EditorialMutationInput = {
  editorialItemId: string;
  actorUserId: string;
  expectedItemVersion: number;
};

export type SubmitEditorialItemForReviewInput = EditorialMutationInput;

export type RequestEditorialChangesInput = EditorialMutationInput & {
  revisionId: string;
  reason: string;
};

export type ApproveEditorialRevisionInput = {
  editorialItemId: string;
  revisionId: string;
  approvedByUserId: string;
  comment?: string | null;
  expectedItemVersion: number;
};

export type RejectEditorialRevisionInput = EditorialMutationInput & {
  revisionId: string;
  reason: string;
};

export type ArchiveEditorialItemInput = EditorialMutationInput & {
  reason?: string | null;
};

export type ScheduleEditorialPublicationInput = EditorialMutationInput & {
  revisionId: string;
  scheduledAt: Date;
  publicationGateInput: PublicationGateInput;
};

export type PublishEditorialRevisionInput = EditorialMutationInput & {
  revisionId: string;
  publicationGateInput: PublicationGateInput;
  idempotencyKey?: string;
};

export type EditorialMutationResult = {
  editorialItemId: string;
  revisionId: string | null;
  status: EditorialWorkflowStatus;
  version: number;
  currentRevisionNumber: number | null;
};

export type EditorialPublicationResult = EditorialMutationResult & {
  publicationId: string;
  effectiveIndexMode: PublicationGateResult["effectiveIndexMode"];
  sitemapEligible: boolean;
  publishedAt: Date | null;
  scheduledAt: Date | null;
};

export type DueScheduledPublication = {
  editorialItemId: string;
  revisionId: string;
  publicationId: string;
  scheduledAt: Date;
  contentFamily: EditorialContentFamily;
  version: number;
};
