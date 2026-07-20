import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";

export const pilotSelectionDispositions = [
  "PRIMARY_PILOT",
  "SECONDARY_BLUEPRINT",
  "BLOCKED_FOR_PILOT"
] as const;

export type PilotSelectionDisposition = (typeof pilotSelectionDispositions)[number];
export type PilotLegalRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type PilotSourceAdequacy = "SUFFICIENT" | "LIMITED" | "INSUFFICIENT";

export type PilotRevisionSourceReference = {
  referenceFingerprint: string;
  sourceType: string;
  authority: string | null;
  confidenceBand: "HIGH" | "MEDIUM" | "LOW";
  usage: "TARGET_SNAPSHOT" | "STRUCTURED_TARGET_EVIDENCE" | "KNOWLEDGE_REFERENCE";
};

export type PilotKnowledgeReference = {
  rawId: string;
  title: string;
  summary: string | null;
  content: string;
  sourceType: string;
  sourceName: string | null;
  authority: string | null;
  version: string;
  confidenceScore: number;
  isPublished: boolean;
  aiUsable: boolean;
  seoUsable: boolean;
  ragUsable: boolean;
  deletedAt: Date | string | null;
};

export type PilotTargetEvidence = {
  rawTargetId: string;
  targetType: string;
  targetFamily: EditorialContentFamily;
  targetExists: boolean;
  legacyServingActive: boolean;
  slugPresent: boolean;
  canonicalPresent: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  processSteps: readonly string[];
  requiredDocuments: readonly string[];
  faqs: readonly { question: string; answer: string }[];
  localContext: readonly string[];
  examples: readonly string[];
  internalLinks: readonly string[];
  updatedAt: Date | string | null;
};

export type PilotRevisionAnalysisInput = {
  rawItemId: string;
  rawRevisionId: string;
  contentFamily: EditorialContentFamily;
  workflowStatus: string;
  itemVersion: number;
  currentRevisionNumber: number | null;
  revisionNumber: number;
  revisionSource: string;
  title: string;
  summary: string | null;
  content: string;
  structuredMetadata: unknown;
  contentScore: number | null;
  uniquenessScore: number | null;
  contentHash: string;
  updatedAt: Date | string;
  approvalCount: number;
  publicationCount: number;
  target: PilotTargetEvidence;
  knowledgeReferences: readonly PilotKnowledgeReference[];
};

export type PilotPriorityComponents = {
  qualityGapScore: number;
  uniquenessGapScore: number;
  structuralGapScore: number;
  sourceAdequacyScore: number;
  legalRiskManageabilityScore: number;
  seoOpportunityScore: number;
  representativeValueScore: number;
  revisionFeasibilityScore: number;
  totalPilotPriorityScore: number;
};

export type PilotExistingScoreState = {
  contentScore: number | null;
  uniquenessScore: number | null;
  contentBand: "UNMEASURED" | "LOW" | "MEDIUM" | "HIGH";
  uniquenessBand: "UNMEASURED" | "LOW" | "MEDIUM" | "HIGH";
};

export type PilotRevisionDiffPlan = {
  preserveSections: string[];
  rewriteSections: string[];
  addSections: string[];
  removeSections: string[];
  headingChanges: string[];
  legalClarifications: string[];
  sourceAdditions: string[];
  seoChanges: string[];
  internalLinkChanges: string[];
  riskDisclosures: string[];
  claimsRequiringLawyerVerification: string[];
};

export type PilotRevisionBlueprint = {
  selectionReason: string;
  currentGaps: string[];
  preserveSections: string[];
  rewriteSections: string[];
  missingSources: string[];
  legalRisks: string[];
  proposedHeadingStructure: string[];
  proposedDepthRange: string;
  seoOpportunities: string[];
  targetQualityBand: "85-94" | "95-100";
  targetUniquenessBand: "80-89" | "90-100";
  proposedPilotOrder: number;
};

export type PilotProvisionalEvaluation = {
  evaluationStatus: "PROVISIONAL_LOCAL_EVALUATION";
  provisionalContentQuality: number;
  provisionalUniquenessRisk: "LOW" | "MEDIUM" | "HIGH";
  headingCoverage: number;
  intentCoverage: number;
  sourceCoverage: number;
  legalSafetyCoverage: number;
  technicalSeoCoverage: number;
  readabilityCoverage: number;
  duplicationRisk: "LOW" | "MEDIUM" | "HIGH";
  lawyerReviewRequired: true;
  controlledImprovementRounds: number;
};

export type PilotProposedRevision = {
  proposedRevisionNumber: 2;
  proposedRevisionSource: "HUMAN";
  proposedInitialAction: "REQUEST_CHANGES_THEN_CREATE_REVISION";
  proposedFinalStatus: "IN_REVIEW";
  title: string;
  summary: string;
  content: string;
  structuredMetadata: Record<string, unknown>;
  changeSummary: string;
  sourceReferences: PilotRevisionSourceReference[];
  legalReviewNotes: string[];
  technicalSeoPlan: string[];
  internalLinkPlan: string[];
  qualityTarget: "95-100";
  uniquenessTarget: "90-100";
  contentScore: null;
  uniquenessScore: null;
  qualityEvaluation: "PENDING_REMEASUREMENT";
  provisionalEvaluation: PilotProvisionalEvaluation;
};

export type PilotRevisionManifestCandidate = {
  rank: number;
  itemIdentityFingerprint: string;
  targetIdentityFingerprint: string;
  currentStateFingerprint: string;
  currentItemVersion: number;
  currentRevisionNumber: number;
  currentRevisionHash: string;
  contentFamily: EditorialContentFamily;
  existingScoreState: PilotExistingScoreState;
  qualityGapSummary: string[];
  sourceAdequacy: PilotSourceAdequacy;
  legalRiskLevel: PilotLegalRiskLevel;
  technicalSeoGapSummary: string[];
  selectionDisposition: PilotSelectionDisposition;
  pilotPriorityComponents: PilotPriorityComponents;
  proposedRevisionStrategy: string[];
  proposedQualityTarget: "85-94" | "95-100";
  blockers: string[];
  warnings: string[];
  revisionDiffPlan: PilotRevisionDiffPlan | null;
  proposedRevision: PilotProposedRevision | null;
  revisionBlueprint: PilotRevisionBlueprint;
};

export type EditorialPilotRevisionManifest = {
  manifestVersion: "editorial-pilot-revision-manifest-v1";
  generatedAt: string;
  environment: "staging";
  projectFingerprint: string;
  postgresMajor: 17;
  appliedMigrationCount: number;
  editorialBaselineFingerprint: string;
  sourceSnapshotFingerprint: string;
  candidateCount: number;
  selectedPrimaryPilotFingerprint: string | null;
  manifestChecksum: string;
  writeOperationsPerformed: 0;
  externalAICallsPerformed: 0;
  candidates: PilotRevisionManifestCandidate[];
};

export type EditorialPilotRevisionManifestInput = {
  generatedAt: Date;
  environment: "staging";
  projectFingerprint: string;
  postgresMajor: 17;
  appliedMigrationCount: number;
  editorialBaselineFingerprint: string;
  inputs: readonly PilotRevisionAnalysisInput[];
  candidateCount?: number;
};
