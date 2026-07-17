import assert from "node:assert/strict";
import { contentFamilyRegistry, getContentFamilyContract } from "../lib/editorial/content-family-registry";
import { evaluatePublicationGate, type PublicationGateInput } from "../lib/editorial/publication-gate";
import {
  approvalMatchesCurrentRevision,
  canEditorialActor,
  createLawyerEditorialView,
  editorialCapabilities,
  editorialActorCapabilities,
  evaluateEditorialTransition,
  type EditorialRiskFlag,
  type EditorialWorkflowStatus
} from "../lib/editorial/workflow-contract";

let assertions = 0;

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

function main() {
  verifyTransitions();
  verifyPublicationGate();
  verifyRisksAndSources();
  verifyRoles();
  verifyContentRegistry();
  verifyLawyerView();
  console.log(`Editorial workflow contract tests passed (${assertions} checks).`);
}

function verifyTransitions() {
  check(transition("IDEA", "AI_DRAFT"), "IDEA -> AI_DRAFT must be allowed.");
  check(transition("IDEA", "IN_REVIEW"), "IDEA -> IN_REVIEW must be allowed.");
  check(transition("AI_DRAFT", "IN_REVIEW"), "AI_DRAFT -> IN_REVIEW must be allowed.");
  check(transition("IN_REVIEW", "APPROVED"), "IN_REVIEW -> APPROVED must be allowed.");
  check(!transition("APPROVED", "PUBLISHED"), "APPROVED -> PUBLISHED must require the publication gate.");
  check(transition("APPROVED", "PUBLISHED", true), "APPROVED -> PUBLISHED must be allowed through the publication gate.");
  check(transition("SCHEDULED", "PUBLISHED", true), "SCHEDULED -> PUBLISHED must be allowed through the publication gate.");
  check(!transition("AI_DRAFT", "PUBLISHED", true), "AI_DRAFT -> PUBLISHED must be forbidden.");
  check(!transition("IN_REVIEW", "PUBLISHED", true), "IN_REVIEW -> PUBLISHED must be forbidden.");
  check(!transition("CHANGES_REQUESTED", "PUBLISHED", true), "CHANGES_REQUESTED -> PUBLISHED must be forbidden.");
  check(!transition("ARCHIVED", "PUBLISHED", true), "ARCHIVED -> PUBLISHED must be forbidden.");
  check(!transition("IDEA", "PUBLISHED", true), "IDEA -> PUBLISHED must be forbidden.");
  check(transition("PUBLISHED", "IN_REVIEW"), "PUBLISHED content must be able to return to review.");
  check(transition("ARCHIVED", "IN_REVIEW"), "ARCHIVED content must be able to return to review.");
}

function verifyPublicationGate() {
  check(gate().allowed, "Approved article at thresholds must pass the publication gate.");
  check(!gate({ legalApprovalPresent: false }).allowed && blocked(gate({ legalApprovalPresent: false }), "LEGAL_APPROVAL_MISSING"), "Missing legal approval must block publication.");
  check(blocked(gate({ approvedByUserIdPresent: false }), "APPROVER_USER_MISSING"), "Missing approver user must block publication.");
  check(blocked(gate({ approvedAtPresent: false }), "APPROVAL_DATE_MISSING"), "Missing approval date must block publication.");
  check(blocked(gate({ currentRevisionMatchesApprovedRevision: false }), "APPROVED_REVISION_OUTDATED"), "A new revision must invalidate old approval.");
  check(approvalMatchesCurrentRevision("revision-4", { legalApprovalRevisionId: "revision-4" }), "Matching approval revision must be current.");
  check(!approvalMatchesCurrentRevision("revision-5", { legalApprovalRevisionId: "revision-4" }), "Revision 5 must not inherit revision 4 approval.");
  check(blocked(gate({ contentScore: 69 }), "CONTENT_SCORE_TOO_LOW"), "Content score 69 must block publication.");
  check(gate({ contentScore: 70 }).allowed, "Content score 70 must pass its threshold.");
  check(blocked(gate({ uniquenessScore: 59 }), "UNIQUENESS_SCORE_TOO_LOW"), "Uniqueness 59 must block publication.");
  check(gate({ uniquenessScore: 60 }).allowed, "Uniqueness 60 must pass its threshold.");
  check(blocked(gate({ technicalSeoPassed: false }), "TECHNICAL_SEO_FAILED"), "Technical SEO failure must block publication.");
  check(blocked(gate({ canonicalValid: false }), "CANONICAL_INVALID"), "Invalid canonical must block publication.");
  check(blocked(gate({ schemaValid: false }), "SCHEMA_INVALID"), "Invalid schema must block publication.");
  check(blocked(gate({ slugValid: false }), "SLUG_INVALID"), "Invalid slug must block publication.");
  check(blocked(gate({ internalLinksValid: false }), "INTERNAL_LINKS_INVALID"), "Invalid internal links must block publication.");
  check(blocked(gate({ workflowStatus: "AI_DRAFT" }), "STATUS_NOT_APPROVED"), "AI draft must not pass publication gate.");
  check(blocked(gate({ workflowStatus: "IN_REVIEW" }), "STATUS_NOT_APPROVED"), "In-review content must not pass publication gate.");
  check(blocked(gate({ workflowStatus: "ARCHIVED" }), "STATUS_NOT_APPROVED") && !gate({ workflowStatus: "ARCHIVED" }).sitemapEligible, "Archived content must stay outside sitemap.");

  const scheduledFuture = gate({ workflowStatus: "SCHEDULED", scheduledAt: new Date("2026-08-01T10:00:00Z") });
  check(blocked(scheduledFuture, "SCHEDULE_NOT_DUE") && !scheduledFuture.allowed, "Scheduled content must not publish before due time.");
  const scheduledDue = gate({ workflowStatus: "SCHEDULED", scheduledAt: new Date("2026-07-01T10:00:00Z") });
  check(scheduledDue.allowed && scheduledDue.publicationMode === "READY_TO_PUBLISH", "Due scheduled content must become a publish candidate.");
  check(blocked(gate({ workflowStatus: "SCHEDULED", scheduledAt: null }), "SCHEDULE_DATE_INVALID"), "Scheduled content without date must be invalid.");
  check(blocked(gate({ workflowStatus: "SCHEDULED", scheduledAt: new Date("2026-07-01T10:00:00Z"), contentFamily: "FAQ" }), "SCHEDULING_NOT_SUPPORTED"), "A family without scheduling support must not be scheduled.");

  const published = gate({ workflowStatus: "PUBLISHED" });
  check(published.allowed && published.effectiveIndexMode === "INDEX" && published.sitemapEligible, "Published passing content must be indexable and sitemap eligible.");
  const noindex = gate({ workflowStatus: "PUBLISHED", noindexRequested: true });
  check(noindex.allowed && noindex.effectiveIndexMode === "NOINDEX" && !noindex.sitemapEligible, "Manual noindex must exclude content from sitemap.");
  check(gate({ workflowStatus: "APPROVED" }).effectiveIndexMode === "NOINDEX" && !gate({ workflowStatus: "APPROVED" }).sitemapEligible, "Approved but unpublished content must not be indexed.");
  check(gate({ workflowStatus: "SCHEDULED", scheduledAt: new Date("2026-07-01T10:00:00Z") }).effectiveIndexMode === "NOINDEX", "Scheduled content must remain noindex until published.");
  check(gate({ workflowStatus: "PUBLISHED", contentScore: 39 }).effectiveIndexMode === "NOINDEX", "Thin content must remain noindex.");
}

function verifyRisksAndSources() {
  check(blocked(gate({ sourceRequirementsSatisfied: false }), "SOURCE_REQUIREMENTS_NOT_MET"), "Missing source requirements must block publication.");
  check(blocked(gate({ riskFlags: [risk("HIGH", "OUTDATED_SOURCE")], legalRiskFlagsResolved: false }), "LEGAL_RISK_UNRESOLVED"), "High unresolved risk must block publication.");
  check(blocked(gate({ riskFlags: [risk("CRITICAL", "INVALID_CITATION")], legalRiskFlagsResolved: false }), "LEGAL_RISK_UNRESOLVED"), "Critical unresolved risk must block publication.");
  const lowRisk = gate({ riskFlags: [risk("LOW", "OUTDATED_SOURCE")] });
  check(lowRisk.allowed && lowRisk.warnings.includes("LOW_RISK_PRESENT"), "Low unresolved risk may be a warning.");
  const mediumRisk = gate({ riskFlags: [risk("MEDIUM", "CITY_CONTEXT_UNVERIFIED")] });
  check(mediumRisk.allowed && mediumRisk.warnings.includes("MEDIUM_RISK_PRESENT"), "Medium unresolved risk may be a warning.");
  check(blocked(gate({ riskFlags: [risk("LOW", "GUARANTEED_OUTCOME_LANGUAGE")] }), "LEGAL_RISK_UNRESOLVED"), "Guaranteed outcome language must always block publication.");
  check(blocked(gate({ riskFlags: [risk("LOW", "PERSONAL_DATA_PRESENT")] }), "LEGAL_RISK_UNRESOLVED"), "Personal data must always block publication.");
  check(blocked(gate({ riskFlags: [risk("LOW", "UNSOURCED_LEGAL_CLAIM")] }), "LEGAL_RISK_UNRESOLVED"), "Unsourced legal claims must always block publication.");
  check(blocked(gate({ contentFamily: "COURT_DECISION", sourceRequirementsSatisfied: false }), "SOURCE_REQUIREMENTS_NOT_MET"), "Court decision without official source must not publish.");
}

function verifyRoles() {
  check(!canEditorialActor({ kind: "AI" }, "approve_legal_content"), "AI must never approve legal content.");
  check(!canEditorialActor({ kind: "AI" }, "publish_content"), "AI must never publish content.");
  check(canEditorialActor({ kind: "AI" }, "create_draft"), "AI may create drafts.");
  check(editorialActorCapabilities({ kind: "USER", role: "SUPER_ADMIN" }).length === editorialCapabilities.length, "SUPER_ADMIN must have all domain capabilities.");
  check(canEditorialActor({ kind: "USER", role: "SUPER_ADMIN" }, "publish_content"), "SUPER_ADMIN may execute gated publication.");
  check(canEditorialActor({ kind: "USER", role: "LAWYER" }, "approve_legal_content"), "LAWYER must approve legal content.");
  check(!canEditorialActor({ kind: "USER", role: "LAWYER" }, "publish_content"), "LAWYER must not directly publish.");
  check(!canEditorialActor({ kind: "USER", role: "EDITOR" }, "publish_content"), "EDITOR must not directly publish.");
  check(canEditorialActor({ kind: "USER", role: "EDITOR" }, "request_review"), "EDITOR must send content to review.");
  check(editorialActorCapabilities({ kind: "USER", role: "CLIENT" }).length === 0, "CLIENT must have no editorial capability.");
}

function verifyContentRegistry() {
  const programmatic = getContentFamilyContract("PROGRAMMATIC_LANDING");
  check(programmatic.minimumContentScore === 70 && programmatic.minimumUniquenessScore === 60, "Programmatic thresholds must remain 70/60.");
  const article = getContentFamilyContract("ARTICLE");
  check(article.minimumContentScore === 70 && article.minimumUniquenessScore === 60, "Article thresholds must be 70/60.");
  check(getContentFamilyContract("FAQ").schemaTypes.includes("FAQPage"), "FAQ must require FAQPage schema contract.");
  const internalNote = getContentFamilyContract("INTERNAL_NOTE");
  check(!internalNote.public && !internalNote.sitemapEligible && internalNote.defaultIndexMode === "NOINDEX", "Internal note must never enter public sitemap.");
  check(!gate({ workflowStatus: "PUBLISHED", contentFamily: "INTERNAL_NOTE" }).allowed, "Internal note must never pass public publication gate.");
  const courtDecision = contentFamilyRegistry.COURT_DECISION;
  check(courtDecision.sourceRequired && courtDecision.requiredMetadata.includes("officialSource"), "Court decision must require official source metadata.");
  check(getContentFamilyContract("KNOWLEDGE_DOCUMENT").supportsRevision, "Knowledge documents must support revision lifecycle.");
  check(getContentFamilyContract("PETITION_TEMPLATE").legalApprovalRequired, "Petition templates must require legal approval.");
}

function verifyLawyerView() {
  const view = createLawyerEditorialView({
    title: "Örnek içerik",
    content: "İncelenecek hukuki içerik.",
    sources: [{ sourceType: "LAW", title: "Resmî kaynak", authority: "Yetkili kurum", sourceUrl: null, sourceDate: null, verified: true }],
    risks: [risk("LOW", "OUTDATED_SOURCE")],
    revisionSummary: "Kaynak açıklaması güncellendi.",
    contentScore: 82,
    uniquenessScore: 74,
    technicalSeoPassed: true,
    blockingReasons: [],
    updatedAt: new Date("2026-07-17T10:00:00Z"),
    technical: {
      slug: "raw-slug",
      canonicalMode: "SELF",
      schemaJson: { raw: true },
      sitemapSettings: { raw: true },
      rawSeoAudit: { raw: true },
      openGraph: { raw: true },
      urlRegistry: { raw: true },
      internalTechnicalId: "technical-id",
      rawAiPrompt: "raw-prompt",
      tokenChunkEmbedding: { raw: true }
    }
  });
  const serialized = JSON.stringify(view);
  check(!serialized.includes("raw-slug") && !serialized.includes("technical-id") && !serialized.includes("raw-prompt"), "Raw technical fields must not leak into lawyer view model.");
  check(view.technicalSeoReady && view.contentScore === 82 && view.uniquenessScore === 74, "Lawyer view must expose only simplified quality results.");
}

function gate(overrides: Partial<PublicationGateInput> = {}) {
  const base: PublicationGateInput = {
    workflowStatus: "APPROVED",
    legalApprovalPresent: true,
    approvedByUserIdPresent: true,
    approvedAtPresent: true,
    currentRevisionMatchesApprovedRevision: true,
    contentScore: 70,
    uniquenessScore: 60,
    sourceRequirementsSatisfied: true,
    legalRiskFlagsResolved: true,
    riskFlags: [],
    technicalSeoPassed: true,
    canonicalValid: true,
    schemaValid: true,
    slugValid: true,
    internalLinksValid: true,
    noindexRequested: false,
    scheduledAt: null,
    currentTime: new Date("2026-07-17T10:00:00Z"),
    contentFamily: "ARTICLE",
    publicVisibilityAllowed: true
  };
  return evaluatePublicationGate({ ...base, ...overrides });
}

function transition(from: EditorialWorkflowStatus, to: EditorialWorkflowStatus, viaPublicationGate = false) {
  return evaluateEditorialTransition({ from, to, viaPublicationGate }).allowed;
}

function blocked(result: ReturnType<typeof gate>, reason: (typeof result.blockingReasons)[number]) {
  return !result.allowed && result.blockingReasons.includes(reason);
}

function risk(level: EditorialRiskFlag["level"], type: EditorialRiskFlag["type"]): EditorialRiskFlag {
  return { level, type, resolved: false, note: null };
}

main();
