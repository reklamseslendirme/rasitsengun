import {
  EditorialApprovalDecision as PrismaEditorialApprovalDecision,
  EditorialContentFamily as PrismaEditorialContentFamily,
  EditorialPublicationAction as PrismaEditorialPublicationAction,
  EditorialRevisionSourceType as PrismaEditorialRevisionSourceType,
  EditorialWorkflowStatus as PrismaEditorialWorkflowStatus
} from "@prisma/client";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import type {
  EditorialApprovalDecision,
  EditorialPublicationAction,
  EditorialRevisionSource,
  EditorialWorkflowStatus
} from "@/lib/editorial/workflow-contract";

const workflowStatusMap: Record<EditorialWorkflowStatus, PrismaEditorialWorkflowStatus> = {
  IDEA: PrismaEditorialWorkflowStatus.IDEA,
  AI_DRAFT: PrismaEditorialWorkflowStatus.AI_DRAFT,
  IN_REVIEW: PrismaEditorialWorkflowStatus.IN_REVIEW,
  CHANGES_REQUESTED: PrismaEditorialWorkflowStatus.CHANGES_REQUESTED,
  APPROVED: PrismaEditorialWorkflowStatus.APPROVED,
  SCHEDULED: PrismaEditorialWorkflowStatus.SCHEDULED,
  PUBLISHED: PrismaEditorialWorkflowStatus.PUBLISHED,
  ARCHIVED: PrismaEditorialWorkflowStatus.ARCHIVED
};

const contentFamilyMap: Record<EditorialContentFamily, PrismaEditorialContentFamily> = {
  PROGRAMMATIC_LANDING: PrismaEditorialContentFamily.PROGRAMMATIC_LANDING,
  SERVICE_AREA: PrismaEditorialContentFamily.SERVICE_AREA,
  ARTICLE: PrismaEditorialContentFamily.ARTICLE,
  FAQ: PrismaEditorialContentFamily.FAQ,
  GLOSSARY_TERM: PrismaEditorialContentFamily.GLOSSARY_TERM,
  PETITION_TEMPLATE: PrismaEditorialContentFamily.PETITION_TEMPLATE,
  DOCUMENT_TEMPLATE: PrismaEditorialContentFamily.DOCUMENT_TEMPLATE,
  COURT_DECISION: PrismaEditorialContentFamily.COURT_DECISION,
  KNOWLEDGE_DOCUMENT: PrismaEditorialContentFamily.KNOWLEDGE_DOCUMENT,
  INTERNAL_NOTE: PrismaEditorialContentFamily.INTERNAL_NOTE
};

const revisionSourceMap: Record<EditorialRevisionSource, PrismaEditorialRevisionSourceType> = {
  HUMAN: PrismaEditorialRevisionSourceType.HUMAN,
  AI: PrismaEditorialRevisionSourceType.AI,
  IMPORT: PrismaEditorialRevisionSourceType.IMPORT,
  SYSTEM: PrismaEditorialRevisionSourceType.SYSTEM
};

const approvalDecisionMap: Record<EditorialApprovalDecision, PrismaEditorialApprovalDecision> = {
  APPROVED: PrismaEditorialApprovalDecision.APPROVED,
  CHANGES_REQUESTED: PrismaEditorialApprovalDecision.CHANGES_REQUESTED,
  REJECTED: PrismaEditorialApprovalDecision.REJECTED
};

const publicationActionMap: Record<EditorialPublicationAction, PrismaEditorialPublicationAction> = {
  SCHEDULED: PrismaEditorialPublicationAction.SCHEDULED,
  PUBLISHED: PrismaEditorialPublicationAction.PUBLISHED,
  UNPUBLISHED: PrismaEditorialPublicationAction.UNPUBLISHED,
  RETURNED_TO_REVIEW: PrismaEditorialPublicationAction.RETURNED_TO_REVIEW,
  ARCHIVED: PrismaEditorialPublicationAction.ARCHIVED
};

export function toPrismaEditorialWorkflowStatus(value: EditorialWorkflowStatus) {
  return workflowStatusMap[value];
}

export function toPrismaEditorialContentFamily(value: EditorialContentFamily) {
  return contentFamilyMap[value];
}

export function toPrismaEditorialRevisionSource(value: EditorialRevisionSource) {
  return revisionSourceMap[value];
}

export function toPrismaEditorialApprovalDecision(value: EditorialApprovalDecision) {
  return approvalDecisionMap[value];
}

export function toPrismaEditorialPublicationAction(value: EditorialPublicationAction) {
  return publicationActionMap[value];
}

export function parseEditorialWorkflowStatus(value: unknown): EditorialWorkflowStatus {
  switch (value) {
    case "IDEA":
    case "AI_DRAFT":
    case "IN_REVIEW":
    case "CHANGES_REQUESTED":
    case "APPROVED":
    case "SCHEDULED":
    case "PUBLISHED":
    case "ARCHIVED":
      return value;
  }
  throw new Error("Unknown editorial workflow status.");
}

export function parseEditorialContentFamily(value: unknown): EditorialContentFamily {
  switch (value) {
    case "PROGRAMMATIC_LANDING":
    case "SERVICE_AREA":
    case "ARTICLE":
    case "FAQ":
    case "GLOSSARY_TERM":
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return value;
  }
  throw new Error("Unknown editorial content family.");
}

export function parseEditorialRevisionSource(value: unknown): EditorialRevisionSource {
  switch (value) {
    case "HUMAN":
    case "AI":
    case "IMPORT":
    case "SYSTEM":
      return value;
  }
  throw new Error("Unknown editorial revision source.");
}

export function parseEditorialApprovalDecision(value: unknown): EditorialApprovalDecision {
  switch (value) {
    case "APPROVED":
    case "CHANGES_REQUESTED":
    case "REJECTED":
      return value;
  }
  throw new Error("Unknown editorial approval decision.");
}

export function parseEditorialPublicationAction(value: unknown): EditorialPublicationAction {
  switch (value) {
    case "SCHEDULED":
    case "PUBLISHED":
    case "UNPUBLISHED":
    case "RETURNED_TO_REVIEW":
    case "ARCHIVED":
      return value;
  }
  throw new Error("Unknown editorial publication action.");
}
