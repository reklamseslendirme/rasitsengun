import { createHash } from "node:crypto";
import { getContentFamilyContract, type EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import { pilotRevisionError } from "@/lib/editorial/pilot-revision-errors";
import type {
  EditorialPilotRevisionManifest,
  EditorialPilotRevisionManifestInput,
  PilotExistingScoreState,
  PilotKnowledgeReference,
  PilotLegalRiskLevel,
  PilotPriorityComponents,
  PilotProposedRevision,
  PilotProvisionalEvaluation,
  PilotRevisionAnalysisInput,
  PilotRevisionBlueprint,
  PilotRevisionDiffPlan,
  PilotRevisionManifestCandidate,
  PilotRevisionSourceReference,
  PilotSourceAdequacy
} from "@/lib/editorial/pilot-revision-types";

const FAMILY_PRIORITY: readonly EditorialContentFamily[] = [
  "SERVICE_AREA",
  "ARTICLE",
  "PROGRAMMATIC_LANDING",
  "FAQ",
  "GLOSSARY_TERM",
  "KNOWLEDGE_DOCUMENT",
  "COURT_DECISION",
  "PETITION_TEMPLATE",
  "DOCUMENT_TEMPLATE",
  "INTERNAL_NOTE"
];
const MAX_CANDIDATES = 5;
const MIN_CANDIDATES = 3;
const MAX_MATCHED_KNOWLEDGE_REFERENCES = 3;

type AnalyzedCandidate = {
  input: PilotRevisionAnalysisInput;
  candidate: PilotRevisionManifestCandidate;
  safePrimary: boolean;
};

export function createEditorialPilotRevisionManifest(input: EditorialPilotRevisionManifestInput): EditorialPilotRevisionManifest {
  const desiredCandidateCount = input.candidateCount ?? MAX_CANDIDATES;
  if (input.inputs.length < MIN_CANDIDATES || desiredCandidateCount < MIN_CANDIDATES || desiredCandidateCount > MAX_CANDIDATES) {
    throw pilotRevisionError("INVALID_INVENTORY", "Pilot inventory or candidate count is invalid.");
  }

  const analyzed = input.inputs.map(analyzeCandidate).sort(compareAnalyzedCandidates);
  const selected = selectDiverseCandidates(analyzed, desiredCandidateCount).sort(compareAnalyzedCandidates);
  const primary = selected.find((entry) => entry.safePrimary);
  if (!primary) throw pilotRevisionError("NO_SAFE_PRIMARY_PILOT", "No source-sufficient pilot candidate is safe for an offline revision draft.");

  const candidates = selected.map((entry, index) => finalizeCandidate(entry, index + 1, entry === primary));
  const sourceSnapshotFingerprint = hashParts([
    "editorial-pilot-source-snapshot-v1",
    ...input.inputs
      .map((entry) => createPilotCurrentStateFingerprint(entry))
      .sort()
  ]);
  const manifestWithoutChecksum: EditorialPilotRevisionManifest = {
    manifestVersion: "editorial-pilot-revision-manifest-v1",
    generatedAt: input.generatedAt.toISOString(),
    environment: input.environment,
    projectFingerprint: input.projectFingerprint,
    postgresMajor: input.postgresMajor,
    appliedMigrationCount: input.appliedMigrationCount,
    editorialBaselineFingerprint: input.editorialBaselineFingerprint,
    sourceSnapshotFingerprint,
    candidateCount: candidates.length,
    selectedPrimaryPilotFingerprint: primary.candidate.itemIdentityFingerprint,
    manifestChecksum: "",
    writeOperationsPerformed: 0,
    externalAICallsPerformed: 0,
    candidates
  };
  return { ...manifestWithoutChecksum, manifestChecksum: calculatePilotRevisionManifestChecksum(manifestWithoutChecksum) };
}

export function calculatePilotRevisionManifestChecksum(manifest: EditorialPilotRevisionManifest) {
  return createHash("sha256").update(stableStringify({ ...manifest, generatedAt: "", manifestChecksum: "" })).digest("hex");
}

export function validatePilotRevisionManifestSafety(
  manifest: EditorialPilotRevisionManifest,
  forbiddenValues: readonly string[]
) {
  const serialized = JSON.stringify(manifest);
  for (const rawValue of forbiddenValues) {
    const value = rawValue.trim();
    if (value && serialized.includes(value)) {
      throw pilotRevisionError("MANIFEST_CONTAINS_SENSITIVE_DATA", `Manifest contains forbidden fingerprint ${hashParts([value]).slice(0, 12)}.`);
    }
  }
  const prohibitedPatterns = [
    /postgres(?:ql)?:\/\//i,
    /(?:password|secret|access[_-]?key|session[_-]?token|csrf[_-]?token)\s*[:=]/i,
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
    /\b(?:kesin kazan|garanti sonu[cç]|en iyi avukat)\b/i,
    /<\s*script\b/i,
    /\bon(?:click|error|load|focus|mouseover)\s*=/i
  ];
  for (const pattern of prohibitedPatterns) {
    if (pattern.test(serialized)) throw pilotRevisionError("MANIFEST_CONTAINS_SENSITIVE_DATA", "Manifest safety scan failed.");
  }
}

export function stableStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  throw pilotRevisionError("INVALID_INVENTORY", "Manifest contains a non-canonical value.");
}

function analyzeCandidate(input: PilotRevisionAnalysisInput): AnalyzedCandidate {
  const cleanContent = sanitizeContent(input.content);
  const text = plainText(cleanContent);
  const structure = inspectStructure(cleanContent);
  const matchedKnowledge = matchKnowledgeReferences(input, text);
  const sourceAdequacyScore = calculateSourceAdequacy(input, matchedKnowledge, text.length);
  const sourceAdequacy = adequacyBand(sourceAdequacyScore);
  const legalRisk = assessLegalRisk(input, text);
  const blockers = blockersFor(input, sourceAdequacy, legalRisk, cleanContent);
  const warnings = warningsFor(input, sourceAdequacy, legalRisk, structure);
  const priority = calculatePriority(input, structure, sourceAdequacyScore, legalRisk, blockers);
  const fingerprints = {
    item: createPilotItemIdentityFingerprint(input.rawItemId),
    target: createPilotTargetIdentityFingerprint(input.target.targetType, input.target.rawTargetId),
    current: createPilotCurrentStateFingerprint(input)
  };
  const candidate: PilotRevisionManifestCandidate = {
    rank: 0,
    itemIdentityFingerprint: fingerprints.item,
    targetIdentityFingerprint: fingerprints.target,
    currentStateFingerprint: fingerprints.current,
    currentItemVersion: input.itemVersion,
    currentRevisionNumber: input.revisionNumber,
    currentRevisionHash: input.contentHash,
    contentFamily: input.contentFamily,
    existingScoreState: scoreState(input.contentScore, input.uniquenessScore),
    qualityGapSummary: qualityGaps(input, structure, text.length),
    sourceAdequacy,
    legalRiskLevel: legalRisk,
    technicalSeoGapSummary: seoGaps(input, structure),
    selectionDisposition: blockers.length > 0 ? "BLOCKED_FOR_PILOT" : "SECONDARY_BLUEPRINT",
    pilotPriorityComponents: priority,
    proposedRevisionStrategy: proposedStrategy(input, structure, sourceAdequacy),
    proposedQualityTarget: sourceAdequacy === "SUFFICIENT" && legalRisk !== "HIGH" && legalRisk !== "CRITICAL" ? "95-100" : "85-94",
    blockers,
    warnings,
    revisionDiffPlan: null,
    proposedRevision: null,
    revisionBlueprint: blueprintFor(input, structure, sourceAdequacy, legalRisk, 0)
  };
  return {
    input,
    candidate,
    safePrimary: blockers.length === 0 && sourceAdequacy === "SUFFICIENT" && (legalRisk === "LOW" || legalRisk === "MEDIUM")
  };
}

function finalizeCandidate(entry: AnalyzedCandidate, rank: number, primary: boolean): PilotRevisionManifestCandidate {
  const revisionDiffPlan = primary ? diffPlanFor(entry.input) : null;
  const proposedRevision = revisionDiffPlan ? proposedRevisionFor(entry.input, revisionDiffPlan) : null;
  return {
    ...entry.candidate,
    rank,
    selectionDisposition: primary ? "PRIMARY_PILOT" : entry.candidate.blockers.length > 0 ? "BLOCKED_FOR_PILOT" : "SECONDARY_BLUEPRINT",
    revisionDiffPlan,
    proposedRevision,
    revisionBlueprint: blueprintFor(
      entry.input,
      inspectStructure(sanitizeContent(entry.input.content)),
      entry.candidate.sourceAdequacy,
      entry.candidate.legalRiskLevel,
      rank
    )
  };
}

function selectDiverseCandidates(analyzed: readonly AnalyzedCandidate[], desired: number) {
  const selected: AnalyzedCandidate[] = [];
  const selectedFingerprints = new Set<string>();
  const familyBest = FAMILY_PRIORITY
    .map((family) => analyzed.find((entry) => entry.input.contentFamily === family))
    .filter(isDefined)
    .sort(compareAnalyzedCandidates);
  for (const entry of familyBest) {
    if (selected.length >= desired) break;
    selected.push(entry);
    selectedFingerprints.add(entry.candidate.itemIdentityFingerprint);
  }
  for (const entry of analyzed) {
    if (selected.length >= desired) break;
    if (selectedFingerprints.has(entry.candidate.itemIdentityFingerprint)) continue;
    selected.push(entry);
    selectedFingerprints.add(entry.candidate.itemIdentityFingerprint);
  }
  return selected;
}

function compareAnalyzedCandidates(left: AnalyzedCandidate, right: AnalyzedCandidate) {
  const priority = right.candidate.pilotPriorityComponents.totalPilotPriorityScore - left.candidate.pilotPriorityComponents.totalPilotPriorityScore;
  if (priority !== 0) return priority;
  const family = FAMILY_PRIORITY.indexOf(left.input.contentFamily) - FAMILY_PRIORITY.indexOf(right.input.contentFamily);
  if (family !== 0) return family;
  return left.candidate.itemIdentityFingerprint.localeCompare(right.candidate.itemIdentityFingerprint);
}

function calculatePriority(
  input: PilotRevisionAnalysisInput,
  structure: ReturnType<typeof inspectStructure>,
  sourceAdequacyScore: number,
  legalRisk: PilotLegalRiskLevel,
  blockers: readonly string[]
): PilotPriorityComponents {
  const qualityGapScore = input.contentScore === null ? 78 : clamp(100 - input.contentScore);
  const uniquenessGapScore = input.uniquenessScore === null ? 68 : clamp(100 - input.uniquenessScore);
  const structuralGapScore = clamp(
    (structure.h1Count === 1 ? 0 : 25)
      + (structure.h2Count >= 3 ? 0 : 25)
      + (structure.listCount > 0 ? 0 : 20)
      + (structure.paragraphCount >= 4 ? 0 : 20)
      + (structure.h3Count > 0 ? 0 : 10)
  );
  const legalRiskManageabilityScore = { LOW: 95, MEDIUM: 78, HIGH: 38, CRITICAL: 0 }[legalRisk];
  const seoGapCount = seoGaps(input, structure).length;
  const seoOpportunityScore = clamp(45 + seoGapCount * 11);
  const representativeValueScore = {
    PROGRAMMATIC_LANDING: 96,
    SERVICE_AREA: 100,
    ARTICLE: 94,
    FAQ: 76,
    GLOSSARY_TERM: 72,
    PETITION_TEMPLATE: 82,
    DOCUMENT_TEMPLATE: 78,
    COURT_DECISION: 84,
    KNOWLEDGE_DOCUMENT: 68,
    INTERNAL_NOTE: 30
  }[input.contentFamily];
  const exactState = input.workflowStatus === "IN_REVIEW"
    && input.currentRevisionNumber === input.revisionNumber
    && input.revisionSource === "IMPORT"
    && input.target.targetExists
    && input.target.targetFamily === input.contentFamily
    && input.approvalCount === 0
    && input.publicationCount === 0;
  const revisionFeasibilityScore = exactState ? clamp(100 - blockers.length * 22) : 0;
  const totalPilotPriorityScore = Math.round(
    qualityGapScore * 0.12
      + uniquenessGapScore * 0.08
      + structuralGapScore * 0.14
      + sourceAdequacyScore * 0.2
      + legalRiskManageabilityScore * 0.16
      + seoOpportunityScore * 0.1
      + representativeValueScore * 0.1
      + revisionFeasibilityScore * 0.1
  );
  return {
    qualityGapScore,
    uniquenessGapScore,
    structuralGapScore,
    sourceAdequacyScore,
    legalRiskManageabilityScore,
    seoOpportunityScore,
    representativeValueScore,
    revisionFeasibilityScore,
    totalPilotPriorityScore
  };
}

function calculateSourceAdequacy(input: PilotRevisionAnalysisInput, knowledge: readonly PilotKnowledgeReference[], textLength: number) {
  let score = textLength >= 1200 ? 45 : textLength >= 600 ? 38 : textLength >= 250 ? 28 : 16;
  if ((input.summary ?? "").trim().length >= 60) score += 7;
  if (input.target.processSteps.length > 0) score += 12;
  if (input.target.requiredDocuments.length > 0) score += 10;
  if (input.target.faqs.length > 0) score += 10;
  if (input.target.localContext.length > 0 || input.target.examples.length > 0) score += 8;
  if (metadataHasSourceSignal(input.structuredMetadata)) score += 5;
  score += Math.min(knowledge.length * 7, 14);
  return clamp(score);
}

function assessLegalRisk(input: PilotRevisionAnalysisInput, text: string): PilotLegalRiskLevel {
  if (/(?:kesin kazan|garanti sonu[cç]|yüzde\s*100|en iyi avukat)/i.test(text)) return "CRITICAL";
  if (/(?:\b\d+\s*(?:gün|ay|yıl)\b|Yargıtay\s+\d|\b\d+\.?\s*madde\b)/i.test(text)) return "HIGH";
  if (input.contentFamily === "PROGRAMMATIC_LANDING" || input.contentFamily === "ARTICLE" || input.contentFamily === "SERVICE_AREA") return "MEDIUM";
  return "LOW";
}

function blockersFor(
  input: PilotRevisionAnalysisInput,
  sourceAdequacy: PilotSourceAdequacy,
  legalRisk: PilotLegalRiskLevel,
  cleanContent: string
) {
  const blockers: string[] = [];
  if (input.workflowStatus !== "IN_REVIEW") blockers.push("WORKFLOW_STATUS_NOT_IN_REVIEW");
  if (input.currentRevisionNumber !== input.revisionNumber) blockers.push("CURRENT_REVISION_MISMATCH");
  if (input.revisionSource !== "IMPORT") blockers.push("CURRENT_REVISION_SOURCE_NOT_IMPORT");
  if (!input.target.targetExists) blockers.push("TARGET_MISSING");
  if (input.target.targetFamily !== input.contentFamily) blockers.push("TARGET_FAMILY_MISMATCH");
  if (input.approvalCount !== 0) blockers.push("APPROVAL_STATE_NOT_EMPTY");
  if (input.publicationCount !== 0) blockers.push("PUBLICATION_STATE_NOT_EMPTY");
  if (sourceAdequacy === "INSUFFICIENT") blockers.push("SOURCE_AUGMENTATION_REQUIRED");
  if (legalRisk === "CRITICAL") blockers.push("PROHIBITED_LEGAL_CLAIM");
  if (/<\s*(?:script|style)\b/i.test(input.content) || /\bon(?:click|error|load|focus)\s*=/i.test(input.content)) blockers.push("UNSAFE_MARKUP_PRESENT");
  if (plainText(cleanContent).length < 80) blockers.push("CONTENT_TOO_THIN_FOR_PILOT");
  return [...new Set(blockers)].sort();
}

function warningsFor(
  input: PilotRevisionAnalysisInput,
  sourceAdequacy: PilotSourceAdequacy,
  legalRisk: PilotLegalRiskLevel,
  structure: ReturnType<typeof inspectStructure>
) {
  const warnings = ["LAWYER_VERIFICATION_REQUIRED", "LEGAL_REAPPROVAL_REQUIRED", "PENDING_REMEASUREMENT"];
  if (sourceAdequacy !== "SUFFICIENT") warnings.push("SOURCE_AUGMENTATION_REQUIRED");
  if (legalRisk === "HIGH") warnings.push("HIGH_RISK_CLAIMS_REQUIRE_SOURCE_CHECK");
  if (input.contentScore === null) warnings.push("CONTENT_SCORE_UNMEASURED");
  if (input.uniquenessScore === null) warnings.push("UNIQUENESS_SCORE_UNMEASURED");
  if (structure.h1Count !== 1 || structure.h2Count < 3) warnings.push("HEADING_STRUCTURE_REWRITE_REQUIRED");
  return [...new Set(warnings)].sort();
}

function proposedStrategy(
  input: PilotRevisionAnalysisInput,
  structure: ReturnType<typeof inspectStructure>,
  sourceAdequacy: PilotSourceAdequacy
) {
  const strategy = [
    "Preserve the exact legacy target and public route.",
    "Create an append-only HUMAN revision after a controlled changes request.",
    "Reorganize verified target material into a user-intent-first structure.",
    "Keep legal approval mandatory and invalidate inherited quality scores."
  ];
  if (structure.h1Count !== 1 || structure.h2Count < 3) strategy.push("Replace the legacy heading hierarchy with one H1 and bounded H2/H3 sections.");
  if (input.target.processSteps.length > 0) strategy.push("Use existing structured process steps without introducing fixed outcome or duration claims.");
  if (sourceAdequacy !== "SUFFICIENT") strategy.push("Augment sources before a future approval or publication decision.");
  return strategy;
}

function qualityGaps(input: PilotRevisionAnalysisInput, structure: ReturnType<typeof inspectStructure>, textLength: number) {
  const gaps: string[] = [];
  if (input.contentScore === null) gaps.push("Current content quality score is unmeasured.");
  else if (input.contentScore < getContentFamilyContract(input.contentFamily).minimumContentScore) gaps.push("Current content quality score is below the family threshold.");
  if (input.uniquenessScore === null) gaps.push("Current uniqueness score is unmeasured.");
  if (structure.h1Count !== 1) gaps.push("A single explicit H1 is not present.");
  if (structure.h2Count < 3) gaps.push("Section coverage is too shallow for a high-quality revision.");
  if (structure.listCount === 0) gaps.push("Process or document information is not scannable.");
  if (textLength < 700 && input.contentFamily !== "FAQ" && input.contentFamily !== "GLOSSARY_TERM") gaps.push("Content depth is limited for the represented search intent.");
  return gaps.length > 0 ? gaps : ["Measured improvement should focus on clarity, sources, and legal review." ];
}

function seoGaps(input: PilotRevisionAnalysisInput, structure: ReturnType<typeof inspectStructure>) {
  const gaps: string[] = [];
  if (!input.target.slugPresent) gaps.push("Slug resolution is missing.");
  if (!input.target.canonicalPresent) gaps.push("Canonical evidence is incomplete.");
  if (!(input.target.seoTitle ?? "").trim()) gaps.push("SEO title evidence is missing.");
  if (!(input.target.seoDescription ?? "").trim()) gaps.push("Meta description evidence is missing.");
  if (structure.h1Count !== 1) gaps.push("H1 contract is incomplete.");
  if (structure.h2Count < 3) gaps.push("Heading coverage is incomplete.");
  if (input.target.internalLinks.length === 0) gaps.push("Internal link plan requires review.");
  return gaps;
}

function scoreState(contentScore: number | null, uniquenessScore: number | null): PilotExistingScoreState {
  return {
    contentScore,
    uniquenessScore,
    contentBand: scoreBand(contentScore),
    uniquenessBand: scoreBand(uniquenessScore)
  };
}

function scoreBand(score: number | null): PilotExistingScoreState["contentBand"] {
  if (score === null) return "UNMEASURED";
  if (score >= 85) return "HIGH";
  if (score >= 70) return "MEDIUM";
  return "LOW";
}

function diffPlanFor(input: PilotRevisionAnalysisInput): PilotRevisionDiffPlan {
  const preserved = sectionFingerprints(input.content).slice(0, 8);
  return {
    preserveSections: preserved.length > 0 ? preserved : ["legacy-content-core"],
    rewriteSections: ["opening-intent-answer", "legacy-long-form-body", "legal-risk-language"],
    addSections: ["process-overview", "document-checklist", "common-risks", "lawyer-support", "general-information-disclaimer"],
    removeSections: ["repetitive-introduction", "unsupported-outcome-or-duration-claims"],
    headingChanges: ["Use one H1.", "Use ordered H2 sections.", "Use H3 only for bounded FAQ questions."],
    legalClarifications: ["Avoid fixed outcome and duration claims.", "State that competent authority and deadlines depend on the concrete file."],
    sourceAdditions: ["Attach target snapshot fingerprints.", "Carry only matched and approved knowledge reference fingerprints."],
    seoChanges: ["Answer user intent in the opening section.", "Keep the existing slug and public route.", "Review title and description without changing canonical serving."],
    internalLinkChanges: input.target.internalLinks.length > 0 ? ["Review existing internal links for relevance."] : ["Add a bounded internal link plan before approval."],
    riskDisclosures: ["General information disclaimer remains mandatory.", "Lawyer review remains mandatory."],
    claimsRequiringLawyerVerification: ["All legal deadlines, competent-authority statements, and source-dependent claims in the preserved legacy material."]
  };
}

function proposedRevisionFor(input: PilotRevisionAnalysisInput, diffPlan: PilotRevisionDiffPlan): PilotProposedRevision {
  const title = sanitizeInline(input.title);
  const summary = boundedSummary(input.summary, input.content, title);
  const sourceReferences = sourceReferencesFor(input);
  const content = composeRevisionContent(input, title, summary);
  const provisionalEvaluation = evaluateDraft(content, sourceReferences, input);
  return {
    proposedRevisionNumber: 2,
    proposedRevisionSource: "HUMAN",
    proposedInitialAction: "REQUEST_CHANGES_THEN_CREATE_REVISION",
    proposedFinalStatus: "IN_REVIEW",
    title,
    summary,
    content,
    structuredMetadata: {
      manifestVersion: "editorial-pilot-revision-manifest-v1",
      qualityEvaluation: "PENDING_REMEASUREMENT",
      previousScoresInvalidated: true,
      legalReviewRequired: true,
      sourceReferenceFingerprints: sourceReferences.map((source) => source.referenceFingerprint),
      processSteps: input.target.processSteps.map(sanitizeInline),
      requiredDocuments: input.target.requiredDocuments.map(sanitizeInline),
      faqCount: input.target.faqs.length,
      internalLinkPlan: input.target.internalLinks.map(sanitizeInline),
      legacyServingPreserved: true,
      slugChangeRequired: false,
      publicServingChangeRequired: false
    },
    changeSummary: "Legacy target material was reorganized into a source-bounded, user-intent-first draft for renewed lawyer review.",
    sourceReferences,
    legalReviewNotes: [
      "Verify all source-dependent legal claims before approval.",
      "Confirm competent authority and deadline statements against the concrete matter.",
      "Do not treat provisional local evaluation as a legal or publication approval."
    ],
    technicalSeoPlan: diffPlan.seoChanges,
    internalLinkPlan: input.target.internalLinks.length > 0
      ? input.target.internalLinks.map((entry) => `Review retained internal link: ${sanitizeInline(entry)}`)
      : ["Identify up to three directly relevant internal pages before approval."],
    qualityTarget: "95-100",
    uniquenessTarget: "90-100",
    contentScore: null,
    uniquenessScore: null,
    qualityEvaluation: "PENDING_REMEASUREMENT",
    provisionalEvaluation
  };
}

function composeRevisionContent(input: PilotRevisionAnalysisInput, title: string, summary: string) {
  const original = sanitizeContent(input.content);
  const processSteps = input.target.processSteps.length > 0
    ? input.target.processSteps
    : [
        "Somut olayın ve mevcut belgelerin ön değerlendirmesi",
        "İddia, savunma ve hukuki risk başlıklarının belirlenmesi",
        "Görev, yetki ve süre konularının dosyaya özgü kontrolü",
        "Başvuru ve takip adımlarının planlanması"
      ];
  const documents = input.target.requiredDocuments.length > 0
    ? input.target.requiredDocuments
    : [
        "Olayı ve işlemi gösteren mevcut belgeler",
        "Taraf ve işlem bilgilerini doğrulayan kayıtlar",
        "Varsa önceki başvuru, karar ve yazışmalar"
      ];
  const faq = input.target.faqs.slice(0, 5);
  const sections = [
    `# ${title}`,
    summary,
    "## Konunun Kapsamı ve İlk Değerlendirme",
    original || summary,
    "## Sürecin Ana Aşamaları",
    numberedList(processSteps),
    "Süre, görevli veya yetkili merci ve izlenecek usul; somut olayın özellikleri ile güncel mevzuata göre ayrıca değerlendirilmelidir.",
    "## Gerekebilecek Belgeler",
    bulletList(documents),
    "Belge listesi her dosyada aynı değildir. Eksik veya çelişkili kayıtlar, değerlendirme ve ispat stratejisini etkileyebilir.",
    "## Sık Yapılan Hatalar ve Riskler",
    bulletList([
      "Dosyaya özgü süre ve usul şartlarını genel bilgilerle aynı kabul etmek",
      "İddiaları destekleyen belgeleri ve önceki işlemleri birlikte değerlendirmemek",
      "Görev, yetki ve taraf sıfatı konularını başvuru öncesinde kontrol etmemek",
      "Genel bilgilendirmeyi somut dosya için kesin hukuki görüş veya sonuç garantisi olarak yorumlamak"
    ])
  ];
  if (input.target.localContext.length > 0 || input.target.examples.length > 0) {
    sections.push(
      "## Yerel ve Uygulamaya İlişkin Bağlam",
      ...input.target.localContext.slice(0, 3).map(sanitizeBlock),
      ...input.target.examples.slice(0, 3).map((entry) => `- ${sanitizeInline(entry)}`)
    );
  }
  if (faq.length > 0) {
    sections.push("## Sık Sorulan Sorular");
    for (const item of faq) sections.push(`### ${sanitizeInline(item.question)}`, sanitizeBlock(item.answer));
  }
  sections.push(
    "## Avukat Desteğinin Rolü",
    "Avukat incelemesi; olayların, belgelerin, sürelerin ve usul seçeneklerinin birlikte değerlendirilmesine yardımcı olur. İzlenecek yol, yalnız dosyaya özgü bilgi ve belgeler incelendikten sonra belirlenebilir.",
    "Randevu talebi oluşturarak dosyanızın kapsamı için ön değerlendirme isteyebilirsiniz.",
    "Ön görüşme formu üzerinden temel bilgileri güvenli biçimde iletebilirsiniz.",
    "## Genel Bilgilendirme",
    "Bu metin genel bilgilendirme amacı taşır; hukuki danışmanlık, sonuç garantisi veya somut dosya için kesin görüş değildir. Güncel mevzuat ve dosyaya özgü koşullar bir avukat tarafından ayrıca değerlendirilmelidir."
  );
  return sections.filter((section) => section.trim().length > 0).join("\n\n");
}

function evaluateDraft(
  content: string,
  sources: readonly PilotRevisionSourceReference[],
  input: PilotRevisionAnalysisInput
): PilotProvisionalEvaluation {
  const structure = inspectStructure(content);
  const text = plainText(content);
  const headingCoverage = clamp((structure.h1Count === 1 ? 35 : 0) + Math.min(structure.h2Count, 6) * 9 + Math.min(structure.h3Count, 2) * 5);
  const intentCoverage = clamp((text.length >= 1200 ? 35 : 22) + (content.includes("Sürecin Ana Aşamaları") ? 25 : 0) + (content.includes("Gerekebilecek Belgeler") ? 20 : 0) + (content.includes("Genel Bilgilendirme") ? 20 : 0));
  const sourceCoverage = clamp(45 + sources.filter((source) => source.usage === "STRUCTURED_TARGET_EVIDENCE").length * 12 + sources.filter((source) => source.usage === "KNOWLEDGE_REFERENCE").length * 8);
  const legalSafetyCoverage = clamp(55 + (content.includes("sonuç garantisi") ? 20 : 0) + (content.includes("somut olay") ? 15 : 0) + (content.includes("güncel mevzuat") ? 10 : 0));
  const technicalSeoCoverage = clamp(45 + (structure.h1Count === 1 ? 20 : 0) + (structure.h2Count >= 5 ? 20 : 0) + (input.target.slugPresent ? 8 : 0) + (input.target.canonicalPresent ? 7 : 0));
  const readabilityCoverage = clamp(55 + (structure.listCount >= 3 ? 20 : 0) + (averageParagraphLength(content) <= 480 ? 15 : 0) + (structure.paragraphCount >= 8 ? 10 : 0));
  const provisionalContentQuality = Math.round((headingCoverage + intentCoverage + sourceCoverage + legalSafetyCoverage + technicalSeoCoverage + readabilityCoverage) / 6);
  const duplicated = duplicateSentenceRatio(content);
  const duplicationRisk = duplicated > 0.2 ? "HIGH" : duplicated > 0.08 ? "MEDIUM" : "LOW";
  return {
    evaluationStatus: "PROVISIONAL_LOCAL_EVALUATION",
    provisionalContentQuality,
    provisionalUniquenessRisk: duplicationRisk,
    headingCoverage,
    intentCoverage,
    sourceCoverage,
    legalSafetyCoverage,
    technicalSeoCoverage,
    readabilityCoverage,
    duplicationRisk,
    lawyerReviewRequired: true,
    controlledImprovementRounds: provisionalContentQuality >= 90 ? 0 : 1
  };
}

function blueprintFor(
  input: PilotRevisionAnalysisInput,
  structure: ReturnType<typeof inspectStructure>,
  sourceAdequacy: PilotSourceAdequacy,
  legalRisk: PilotLegalRiskLevel,
  rank: number
): PilotRevisionBlueprint {
  return {
    selectionReason: "The candidate represents a recurring public content family and has a measurable, source-bounded revision opportunity.",
    currentGaps: qualityGaps(input, structure, plainText(input.content).length),
    preserveSections: sectionFingerprints(input.content).slice(0, 6),
    rewriteSections: ["opening answer", "heading hierarchy", "risk and disclaimer language"],
    missingSources: sourceAdequacy === "SUFFICIENT" ? [] : ["Source augmentation and lawyer verification are required before approval."],
    legalRisks: legalRisk === "LOW" ? ["Standard lawyer verification remains required."] : ["Source-dependent legal claims require explicit lawyer verification."],
    proposedHeadingStructure: ["H1: exact current title", "H2: scope and first answer", "H2: process", "H2: documents", "H2: risks", "H2: lawyer support", "H2: disclaimer"],
    proposedDepthRange: input.contentFamily === "FAQ" || input.contentFamily === "GLOSSARY_TERM" ? "500-900 words" : "900-1500 words",
    seoOpportunities: seoGaps(input, structure),
    targetQualityBand: sourceAdequacy === "SUFFICIENT" && legalRisk !== "HIGH" && legalRisk !== "CRITICAL" ? "95-100" : "85-94",
    targetUniquenessBand: sourceAdequacy === "SUFFICIENT" ? "90-100" : "80-89",
    proposedPilotOrder: rank
  };
}

function sourceReferencesFor(input: PilotRevisionAnalysisInput): PilotRevisionSourceReference[] {
  const references: PilotRevisionSourceReference[] = [{
    referenceFingerprint: hashParts(["pilot-target-snapshot", input.target.targetType, input.target.rawTargetId, input.contentHash]),
    sourceType: input.target.targetType,
    authority: null,
    confidenceBand: "HIGH",
    usage: "TARGET_SNAPSHOT"
  }];
  if (input.target.processSteps.length + input.target.requiredDocuments.length + input.target.faqs.length > 0) {
    references.push({
      referenceFingerprint: hashParts(["pilot-structured-evidence", input.target.rawTargetId, stableStringify({
        processSteps: input.target.processSteps,
        requiredDocuments: input.target.requiredDocuments,
        faqs: input.target.faqs
      })]),
      sourceType: "STRUCTURED_TARGET_EVIDENCE",
      authority: null,
      confidenceBand: "HIGH",
      usage: "STRUCTURED_TARGET_EVIDENCE"
    });
  }
  const matched = matchKnowledgeReferences(input, plainText(input.content));
  for (const source of matched) {
    references.push({
      referenceFingerprint: hashParts(["pilot-knowledge-reference", source.rawId, source.sourceType, source.version ?? ""]),
      sourceType: source.sourceType,
      authority: sanitizeNullableInline(source.authority ?? source.sourceName),
      confidenceBand: source.confidenceScore >= 85 ? "HIGH" : source.confidenceScore >= 70 ? "MEDIUM" : "LOW",
      usage: "KNOWLEDGE_REFERENCE"
    });
  }
  return references;
}

function matchKnowledgeReferences(input: PilotRevisionAnalysisInput, text: string) {
  const queryTokens = tokenSet(`${input.title} ${input.summary ?? ""} ${text.slice(0, 4000)}`);
  return input.knowledgeReferences
    .filter((reference) => reference.deletedAt === null && reference.isPublished && (reference.aiUsable || reference.ragUsable || reference.seoUsable))
    .map((reference) => ({ reference, overlap: tokenOverlap(queryTokens, tokenSet(`${reference.title} ${reference.summary ?? ""} ${reference.content.slice(0, 3000)}`)) }))
    .filter((entry) => entry.overlap >= 0.08)
    .sort((left, right) => right.overlap - left.overlap || hashParts([left.reference.rawId]).localeCompare(hashParts([right.reference.rawId])))
    .slice(0, MAX_MATCHED_KNOWLEDGE_REFERENCES)
    .map((entry) => entry.reference);
}

export function createPilotItemIdentityFingerprint(rawItemId: string) {
  return hashParts(["editorial-pilot-item-v1", rawItemId]);
}

export function createPilotTargetIdentityFingerprint(targetType: string, rawTargetId: string) {
  return hashParts(["editorial-pilot-target-v1", targetType, rawTargetId]);
}

export function createPilotCurrentStateFingerprint(input: Pick<
  PilotRevisionAnalysisInput,
  | "rawItemId"
  | "rawRevisionId"
  | "contentFamily"
  | "workflowStatus"
  | "itemVersion"
  | "currentRevisionNumber"
  | "revisionNumber"
  | "revisionSource"
  | "contentHash"
  | "updatedAt"
  | "approvalCount"
  | "publicationCount"
  | "target"
>) {
  return hashParts([
    "editorial-pilot-current-state-v1",
    input.rawItemId,
    input.rawRevisionId,
    input.rawItemId,
    input.target.rawTargetId,
    input.contentFamily,
    input.workflowStatus,
    String(input.itemVersion),
    String(input.currentRevisionNumber ?? ""),
    String(input.revisionNumber),
    input.revisionSource,
    input.contentHash,
    normalizeDate(input.updatedAt),
    String(input.approvalCount),
    String(input.publicationCount),
    String(input.target.legacyServingActive)
  ]);
}

function adequacyBand(score: number): PilotSourceAdequacy {
  if (score >= 70) return "SUFFICIENT";
  if (score >= 50) return "LIMITED";
  return "INSUFFICIENT";
}

function inspectStructure(content: string) {
  const normalized = content.replace(/<h1\b[^>]*>/gi, "\n# ").replace(/<h2\b[^>]*>/gi, "\n## ").replace(/<h3\b[^>]*>/gi, "\n### ");
  const lines = normalized.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return {
    h1Count: lines.filter((line) => /^#\s+/.test(line)).length,
    h2Count: lines.filter((line) => /^##\s+/.test(line)).length,
    h3Count: lines.filter((line) => /^###\s+/.test(line)).length,
    listCount: lines.filter((line) => /^(?:[-*]\s+|\d+[.)]\s+)/.test(line)).length,
    paragraphCount: plainText(content).split(/\n\s*\n|(?<=[.!?])\s+(?=[A-ZÇĞİÖŞÜ])/).filter((entry) => entry.trim().length > 35).length
  };
}

function sectionFingerprints(content: string) {
  const sections = sanitizeContent(content).split(/\n(?=#{1,3}\s)|\n{2,}/).map(plainText).filter((entry) => entry.length > 30);
  return sections.map((section) => `section:${hashParts([section]).slice(0, 16)}`);
}

function metadataHasSourceSignal(value: unknown) {
  if (!isPlainObject(value)) return false;
  return value.importedFor === "legal_reapproval" || (Array.isArray(value.sources) && value.sources.length > 0);
}

function sanitizeContent(value: string) {
  return value
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/\s+on(?:click|error|load|focus|mouseover)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/\s*(?:p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[iletişim bilgisi kaldırıldı]")
    .replace(/\b(?:\+?90\s*)?0?5\d{2}(?:[\s.-]*\d{3}){2,3}\b/g, "[telefon bilgisi kaldırıldı]")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function plainText(value: string) {
  return sanitizeContent(value).replace(/#{1,6}\s*/g, "").replace(/\s+/g, " ").trim();
}

function sanitizeInline(value: string) {
  return plainText(value).slice(0, 300);
}

function sanitizeNullableInline(value: string | null) {
  if (!value) return null;
  const clean = sanitizeInline(value);
  return clean || null;
}

function sanitizeBlock(value: string) {
  return sanitizeContent(value).slice(0, 4000);
}

function boundedSummary(summary: string | null, content: string, fallback: string) {
  const clean = sanitizeInline(summary ?? "");
  if (clean.length >= 50) return clean.slice(0, 500);
  const first = plainText(content).split(/(?<=[.!?])\s+/)[0] ?? "";
  return (first.length >= 50 ? first : `${fallback} hakkında temel süreç, belge ve risk başlıklarını açıklayan genel bilgilendirme.`).slice(0, 500);
}

function numberedList(values: readonly string[]) {
  return values.slice(0, 10).map((value, index) => `${index + 1}. ${sanitizeInline(value)}`).join("\n");
}

function bulletList(values: readonly string[]) {
  return values.slice(0, 12).map((value) => `- ${sanitizeInline(value)}`).join("\n");
}

function averageParagraphLength(content: string) {
  const paragraphs = content.split(/\n{2,}/).map(plainText).filter(Boolean);
  return paragraphs.length === 0 ? 0 : paragraphs.reduce((sum, paragraph) => sum + paragraph.length, 0) / paragraphs.length;
}

function duplicateSentenceRatio(content: string) {
  const sentences = plainText(content).toLocaleLowerCase("tr-TR").split(/(?<=[.!?])\s+/).map((entry) => entry.trim()).filter((entry) => entry.length > 35);
  if (sentences.length === 0) return 0;
  return (sentences.length - new Set(sentences).size) / sentences.length;
}

function tokenSet(value: string) {
  return new Set(value.toLocaleLowerCase("tr-TR").normalize("NFKC").split(/[^\p{L}\p{N}]+/u).filter((token) => token.length >= 4));
}

function tokenOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  if (left.size === 0 || right.size === 0) return 0;
  let matches = 0;
  for (const token of left) if (right.has(token)) matches += 1;
  return matches / Math.min(left.size, right.size);
}

function hashParts(parts: readonly string[]) {
  return createHash("sha256").update(parts.join("\u001f")).digest("hex");
}

function normalizeDate(value: Date | string | null) {
  if (!value) return "";
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function clamp(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}
