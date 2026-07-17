export const editorialWorkflowStatuses = [
  "IDEA",
  "AI_DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "SCHEDULED",
  "PUBLISHED",
  "ARCHIVED"
] as const;

export type EditorialWorkflowStatus = (typeof editorialWorkflowStatuses)[number];

export const editorialCapabilities = [
  "create_draft",
  "request_review",
  "edit_content",
  "request_changes",
  "approve_legal_content",
  "schedule_publication",
  "publish_content",
  "unpublish_or_archive",
  "view_technical_seo",
  "edit_technical_seo",
  "manage_sources",
  "view_audit_history"
] as const;

export type EditorialCapability = (typeof editorialCapabilities)[number];
export type EditorialUserRole = "SUPER_ADMIN" | "ADMIN" | "LAWYER" | "EDITOR" | "ASSISTANT" | "CLIENT";
export type EditorialActor = { kind: "USER"; role: EditorialUserRole } | { kind: "AI" };

const transitions: Record<EditorialWorkflowStatus, readonly EditorialWorkflowStatus[]> = {
  IDEA: ["AI_DRAFT", "IN_REVIEW"],
  AI_DRAFT: ["IN_REVIEW", "ARCHIVED"],
  IN_REVIEW: ["CHANGES_REQUESTED", "APPROVED", "ARCHIVED"],
  CHANGES_REQUESTED: ["AI_DRAFT", "IN_REVIEW", "ARCHIVED"],
  APPROVED: ["SCHEDULED", "PUBLISHED", "IN_REVIEW", "ARCHIVED"],
  SCHEDULED: ["PUBLISHED", "IN_REVIEW", "ARCHIVED"],
  PUBLISHED: ["IN_REVIEW", "ARCHIVED"],
  ARCHIVED: ["IN_REVIEW"]
};

const capabilitiesByRole: Record<EditorialUserRole, readonly EditorialCapability[]> = {
  SUPER_ADMIN: editorialCapabilities,
  ADMIN: editorialCapabilities,
  LAWYER: [
    "create_draft",
    "request_review",
    "edit_content",
    "request_changes",
    "approve_legal_content",
    "schedule_publication",
    "unpublish_or_archive",
    "view_technical_seo",
    "manage_sources",
    "view_audit_history"
  ],
  EDITOR: [
    "create_draft",
    "request_review",
    "edit_content",
    "request_changes",
    "unpublish_or_archive",
    "view_technical_seo",
    "edit_technical_seo",
    "manage_sources",
    "view_audit_history"
  ],
  ASSISTANT: ["create_draft", "request_review", "edit_content", "view_audit_history"],
  CLIENT: []
};

export type EditorialTransitionDecision = {
  allowed: boolean;
  requiresPublicationGate: boolean;
  reason: "ALLOWED" | "TRANSITION_NOT_ALLOWED" | "PUBLICATION_GATE_REQUIRED";
};

export function evaluateEditorialTransition(input: {
  from: EditorialWorkflowStatus;
  to: EditorialWorkflowStatus;
  viaPublicationGate?: boolean;
}): EditorialTransitionDecision {
  if (!transitions[input.from].includes(input.to)) {
    return { allowed: false, requiresPublicationGate: input.to === "PUBLISHED", reason: "TRANSITION_NOT_ALLOWED" };
  }
  if (input.to === "PUBLISHED" && !input.viaPublicationGate) {
    return { allowed: false, requiresPublicationGate: true, reason: "PUBLICATION_GATE_REQUIRED" };
  }
  return { allowed: true, requiresPublicationGate: input.to === "PUBLISHED", reason: "ALLOWED" };
}

export function editorialActorCapabilities(actor: EditorialActor): readonly EditorialCapability[] {
  return actor.kind === "AI" ? ["create_draft"] : capabilitiesByRole[actor.role];
}

export function canEditorialActor(actor: EditorialActor, capability: EditorialCapability) {
  return editorialActorCapabilities(actor).includes(capability);
}

export const editorialRevisionSourceTypes = ["HUMAN", "AI", "IMPORT", "SYSTEM"] as const;
export type EditorialRevisionSource = (typeof editorialRevisionSourceTypes)[number];

export const editorialApprovalDecisions = ["APPROVED", "CHANGES_REQUESTED", "REJECTED"] as const;
export type EditorialApprovalDecision = (typeof editorialApprovalDecisions)[number];

export const editorialPublicationActions = ["SCHEDULED", "PUBLISHED", "UNPUBLISHED", "RETURNED_TO_REVIEW", "ARCHIVED"] as const;
export type EditorialPublicationAction = (typeof editorialPublicationActions)[number];

export type EditorialRevision = {
  revisionId: string;
  revisionNumber: number;
  createdBy: string | null;
  createdAt: Date;
  sourceType: EditorialRevisionSource;
  changeSummary: string | null;
};

export type EditorialApproval = {
  legalApprovalRevisionId: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  rejectionReason: string | null;
  changeRequestReason: string | null;
  publicationRevisionId: string | null;
};

export function approvalMatchesCurrentRevision(currentRevisionId: string, approval: Pick<EditorialApproval, "legalApprovalRevisionId">) {
  return Boolean(approval.legalApprovalRevisionId && approval.legalApprovalRevisionId === currentRevisionId);
}

export const editorialSourceTypes = [
  "LAW",
  "REGULATION",
  "OFFICIAL_GAZETTE",
  "COURT_DECISION",
  "CONSTITUTIONAL_COURT_DECISION",
  "ECHR_DECISION",
  "OFFICIAL_GUIDANCE",
  "INTERNAL_KNOWLEDGE",
  "EDITOR_NOTE",
  "OTHER"
] as const;

export type EditorialSourceType = (typeof editorialSourceTypes)[number];

export type EditorialSourceReference = {
  sourceType: EditorialSourceType;
  title: string;
  authority: string | null;
  sourceUrl: string | null;
  sourceDate: Date | null;
  verified: boolean;
};

export const editorialRiskLevels = ["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type EditorialRiskLevel = (typeof editorialRiskLevels)[number];

export const editorialRiskTypes = [
  "UNSOURCED_LEGAL_CLAIM",
  "OUTDATED_SOURCE",
  "INVALID_CITATION",
  "GUARANTEED_OUTCOME_LANGUAGE",
  "MISLEADING_DEADLINE",
  "JURISDICTION_MISMATCH",
  "CITY_CONTEXT_UNVERIFIED",
  "DUPLICATE_CONTENT",
  "PERSONAL_DATA_PRESENT",
  "PROHIBITED_ADVERTISING_LANGUAGE"
] as const;

export type EditorialRiskType = (typeof editorialRiskTypes)[number];

export type EditorialRiskFlag = {
  type: EditorialRiskType;
  level: EditorialRiskLevel;
  resolved: boolean;
  note: string | null;
};

export type LawyerEditorialViewInput = {
  title: string;
  content: string;
  sources: EditorialSourceReference[];
  risks: EditorialRiskFlag[];
  revisionSummary: string | null;
  contentScore: number;
  uniquenessScore: number;
  technicalSeoPassed: boolean;
  blockingReasons: readonly string[];
  updatedAt: Date;
  technical: {
    slug: string;
    canonicalMode: string;
    schemaJson: unknown;
    sitemapSettings: unknown;
    rawSeoAudit: unknown;
    openGraph: unknown;
    urlRegistry: unknown;
    internalTechnicalId: string;
    rawAiPrompt: string | null;
    tokenChunkEmbedding: unknown;
  };
};

export function createLawyerEditorialView(input: LawyerEditorialViewInput) {
  return {
    title: input.title,
    content: input.content,
    sources: input.sources,
    risks: input.risks,
    revisionSummary: input.revisionSummary,
    contentScore: input.contentScore,
    uniquenessScore: input.uniquenessScore,
    technicalSeoReady: input.technicalSeoPassed,
    blockingReasons: input.blockingReasons,
    updatedAt: input.updatedAt
  };
}
