import { getContentFamilyContract, type EditorialContentFamily, type EditorialIndexMode } from "@/lib/editorial/content-family-registry";
import type { EditorialRiskFlag, EditorialWorkflowStatus } from "@/lib/editorial/workflow-contract";

export const publicationBlockingReasons = [
  "STATUS_NOT_APPROVED",
  "LEGAL_APPROVAL_MISSING",
  "APPROVER_USER_MISSING",
  "APPROVAL_DATE_MISSING",
  "APPROVED_REVISION_OUTDATED",
  "CONTENT_SCORE_TOO_LOW",
  "UNIQUENESS_SCORE_TOO_LOW",
  "SOURCE_REQUIREMENTS_NOT_MET",
  "LEGAL_RISK_UNRESOLVED",
  "TECHNICAL_SEO_FAILED",
  "CANONICAL_INVALID",
  "SCHEMA_INVALID",
  "SLUG_INVALID",
  "INTERNAL_LINKS_INVALID",
  "PUBLIC_VISIBILITY_DENIED",
  "SCHEDULING_NOT_SUPPORTED",
  "SCHEDULE_DATE_INVALID",
  "SCHEDULE_NOT_DUE"
] as const;

export type PublicationBlockingReason = (typeof publicationBlockingReasons)[number];
export type PublicationWarning = "LOW_RISK_PRESENT" | "MEDIUM_RISK_PRESENT" | "NOINDEX_REQUESTED";
export type PublicationMode = "BLOCKED" | "IMMEDIATE" | "READY_TO_PUBLISH" | "PUBLISHED";
export type EditorialNextAction = "EDIT_CONTENT" | "REQUEST_REVIEW" | "REQUEST_CHANGES" | "SCHEDULE" | "PUBLISH" | "ARCHIVE" | "RETURN_TO_REVIEW";

export type PublicationGateInput = {
  workflowStatus: EditorialWorkflowStatus;
  legalApprovalPresent: boolean;
  approvedByUserIdPresent: boolean;
  approvedAtPresent: boolean;
  currentRevisionMatchesApprovedRevision: boolean;
  contentScore: number;
  uniquenessScore: number;
  sourceRequirementsSatisfied: boolean;
  legalRiskFlagsResolved: boolean;
  riskFlags: readonly EditorialRiskFlag[];
  technicalSeoPassed: boolean;
  canonicalValid: boolean;
  schemaValid: boolean;
  slugValid: boolean;
  internalLinksValid: boolean;
  noindexRequested: boolean;
  scheduledAt: Date | null;
  currentTime: Date;
  contentFamily: EditorialContentFamily;
  publicVisibilityAllowed: boolean;
};

export type PublicationGateResult = {
  allowed: boolean;
  blockingReasons: PublicationBlockingReason[];
  warnings: PublicationWarning[];
  nextAllowedActions: EditorialNextAction[];
  effectiveIndexMode: EditorialIndexMode;
  sitemapEligible: boolean;
  publicationMode: PublicationMode;
};

const publishableStatuses: readonly EditorialWorkflowStatus[] = ["APPROVED", "SCHEDULED", "PUBLISHED"];
const alwaysBlockingRiskTypes = new Set(["UNSOURCED_LEGAL_CLAIM", "GUARANTEED_OUTCOME_LANGUAGE", "PERSONAL_DATA_PRESENT"]);

export function evaluatePublicationGate(input: PublicationGateInput): PublicationGateResult {
  const contract = getContentFamilyContract(input.contentFamily);
  const blockingReasons: PublicationBlockingReason[] = [];
  const warnings: PublicationWarning[] = [];

  if (!publishableStatuses.includes(input.workflowStatus)) blockingReasons.push("STATUS_NOT_APPROVED");
  if (contract.legalApprovalRequired) {
    if (!input.legalApprovalPresent) blockingReasons.push("LEGAL_APPROVAL_MISSING");
    if (!input.approvedByUserIdPresent) blockingReasons.push("APPROVER_USER_MISSING");
    if (!input.approvedAtPresent) blockingReasons.push("APPROVAL_DATE_MISSING");
    if (!input.currentRevisionMatchesApprovedRevision) blockingReasons.push("APPROVED_REVISION_OUTDATED");
  }
  if (input.contentScore < contract.minimumContentScore) blockingReasons.push("CONTENT_SCORE_TOO_LOW");
  if (input.uniquenessScore < contract.minimumUniquenessScore) blockingReasons.push("UNIQUENESS_SCORE_TOO_LOW");
  if (contract.sourceRequired && !input.sourceRequirementsSatisfied) blockingReasons.push("SOURCE_REQUIREMENTS_NOT_MET");
  if (!input.legalRiskFlagsResolved || hasBlockingRisk(input.riskFlags)) blockingReasons.push("LEGAL_RISK_UNRESOLVED");
  if (contract.seoRequired && !input.technicalSeoPassed) blockingReasons.push("TECHNICAL_SEO_FAILED");
  if (contract.seoRequired && !input.canonicalValid) blockingReasons.push("CANONICAL_INVALID");
  if (contract.seoRequired && !input.schemaValid) blockingReasons.push("SCHEMA_INVALID");
  if (contract.public && !input.slugValid) blockingReasons.push("SLUG_INVALID");
  if (contract.seoRequired && !input.internalLinksValid) blockingReasons.push("INTERNAL_LINKS_INVALID");
  if (!contract.public || !input.publicVisibilityAllowed) blockingReasons.push("PUBLIC_VISIBILITY_DENIED");

  if (input.workflowStatus === "SCHEDULED") {
    if (!contract.supportsScheduling) blockingReasons.push("SCHEDULING_NOT_SUPPORTED");
    if (!input.scheduledAt) blockingReasons.push("SCHEDULE_DATE_INVALID");
    else if (input.scheduledAt.getTime() > input.currentTime.getTime()) blockingReasons.push("SCHEDULE_NOT_DUE");
  } else if (input.workflowStatus === "APPROVED" && input.scheduledAt && input.scheduledAt.getTime() > input.currentTime.getTime()) {
    blockingReasons.push("SCHEDULE_NOT_DUE");
  }

  if (input.riskFlags.some((risk) => !risk.resolved && risk.level === "LOW")) warnings.push("LOW_RISK_PRESENT");
  if (input.riskFlags.some((risk) => !risk.resolved && risk.level === "MEDIUM")) warnings.push("MEDIUM_RISK_PRESENT");
  if (input.noindexRequested) warnings.push("NOINDEX_REQUESTED");

  const uniqueBlockingReasons = [...new Set(blockingReasons)];
  const uniqueWarnings = [...new Set(warnings)];
  const allowed = uniqueBlockingReasons.length === 0;
  const effectiveIndexMode: EditorialIndexMode = allowed && input.workflowStatus === "PUBLISHED" && !input.noindexRequested ? "INDEX" : "NOINDEX";
  const sitemapEligible = Boolean(allowed && input.workflowStatus === "PUBLISHED" && contract.sitemapEligible && effectiveIndexMode === "INDEX");
  return {
    allowed,
    blockingReasons: uniqueBlockingReasons,
    warnings: uniqueWarnings,
    nextAllowedActions: nextActions(input.workflowStatus, allowed),
    effectiveIndexMode,
    sitemapEligible,
    publicationMode: publicationMode(input.workflowStatus, allowed)
  };
}

function hasBlockingRisk(risks: readonly EditorialRiskFlag[]) {
  return risks.some((risk) => !risk.resolved && (risk.level === "HIGH" || risk.level === "CRITICAL" || alwaysBlockingRiskTypes.has(risk.type)));
}

function nextActions(status: EditorialWorkflowStatus, allowed: boolean): EditorialNextAction[] {
  if (!allowed) return ["EDIT_CONTENT", "REQUEST_REVIEW", "ARCHIVE"];
  if (status === "APPROVED") return ["SCHEDULE", "PUBLISH", "ARCHIVE"];
  if (status === "SCHEDULED") return ["PUBLISH", "RETURN_TO_REVIEW", "ARCHIVE"];
  if (status === "PUBLISHED") return ["RETURN_TO_REVIEW", "ARCHIVE"];
  return ["REQUEST_REVIEW", "ARCHIVE"];
}

function publicationMode(status: EditorialWorkflowStatus, allowed: boolean): PublicationMode {
  if (!allowed) return "BLOCKED";
  if (status === "PUBLISHED") return "PUBLISHED";
  if (status === "SCHEDULED") return "READY_TO_PUBLISH";
  return "IMMEDIATE";
}
