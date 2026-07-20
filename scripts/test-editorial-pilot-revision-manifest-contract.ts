import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  calculatePilotRevisionManifestChecksum,
  createEditorialPilotRevisionManifest,
  validatePilotRevisionManifestSafety
} from "../lib/editorial/pilot-revision-analysis";
import type { EditorialContentFamily } from "../lib/editorial/content-family-registry";
import type { PilotRevisionAnalysisInput } from "../lib/editorial/pilot-revision-types";

let checks = 0;

function main() {
  const analysisSource = read("lib/editorial/pilot-revision-analysis.ts");
  const stagingSource = read("scripts/test-staging-editorial-pilot-revision-analysis.ts");
  const typesSource = read("lib/editorial/pilot-revision-types.ts");
  const packageSource = read("package.json");
  const inputs = syntheticInputs();
  const first = createEditorialPilotRevisionManifest(manifestInput(inputs, new Date("2026-07-20T08:00:00.000Z")));
  const second = createEditorialPilotRevisionManifest(manifestInput([...inputs].reverse(), new Date("2026-07-20T09:00:00.000Z")));
  const primary = first.candidates.find((candidate) => candidate.selectionDisposition === "PRIMARY_PILOT");
  const secondary = first.candidates.filter((candidate) => candidate.selectionDisposition === "SECONDARY_BLUEPRINT");
  const blocked = first.candidates.find((candidate) => candidate.selectionDisposition === "BLOCKED_FOR_PILOT");
  assert.ok(primary, "primary_pilot_missing");

  check(!stagingSource.includes("revision-workflow-service"), "Real staging mutation service is not imported.");
  check(!stagingSource.includes("editorial-revision-actions"), "Revision server actions are not imported.");
  check(!/editorialRevision\.(?:create|update|delete|upsert)/.test(stagingSource), "Revision mutation is absent.");
  check(!/auditLog\.(?:create|update|delete|upsert)/.test(stagingSource), "Audit mutation is absent.");
  check(!/editorialApproval\.(?:create|update|delete|upsert)/.test(stagingSource), "Approval mutation is absent.");
  check(!/editorialPublication\.(?:create|update|delete|upsert)/.test(stagingSource), "Publication mutation is absent.");
  check(!stagingSource.includes("$executeRaw"), "$executeRaw is absent.");
  check(!stagingSource.includes("$executeRawUnsafe"), "$executeRawUnsafe is absent.");
  check(stagingSource.includes("EDITORIAL_STAGING_PILOT_REVISION_ANALYSIS_APPROVED"), "Read-only analysis approval is mandatory.");
  check(stagingSource.includes("FORBIDDEN_FLAGS") && stagingSource.includes("EDITORIAL_REVISION_MUTATIONS_ENABLED"), "Write approvals fail closed.");
  check(stagingSource.includes("production_signal_rejected"), "Production signals fail closed.");
  check(stagingSource.includes("EXPECTED_PROJECT_FINGERPRINT"), "Project fingerprint is guarded.");
  check(stagingSource.includes("68/68/68/0/0") && stagingSource.includes("staging_editorial_item_mismatch"), "Editorial baseline is guarded.");
  check(first.candidateCount >= 3 && first.candidateCount <= 5, "Candidate count is between three and five.");
  check(new Set(first.candidates.map((candidate) => candidate.contentFamily)).size >= 3, "At least three families are represented.");
  check(first.manifestChecksum === second.manifestChecksum, "Ranking and checksum are deterministic across input order and generatedAt.");
  check(first.candidates.map((candidate) => candidate.itemIdentityFingerprint).join(":") === second.candidates.map((candidate) => candidate.itemIdentityFingerprint).join(":"), "Candidate tie-break order is deterministic.");
  check(first.candidates.every((candidate) => candidate.pilotPriorityComponents.sourceAdequacyScore >= 0), "Source adequacy is scored.");
  check(first.candidates.every((candidate) => ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(candidate.legalRiskLevel)), "Legal risk is classified.");
  check(first.candidates.every((candidate) => candidate.qualityGapSummary.length > 0), "Quality gaps are explained.");
  check(first.candidates.every((candidate) => candidate.existingScoreState.uniquenessBand.length > 0), "Uniqueness gaps are represented.");
  check(first.candidates.every((candidate) => candidate.pilotPriorityComponents.seoOpportunityScore >= 0), "SEO opportunity is scored.");
  check(blocked?.itemIdentityFingerprint !== first.selectedPrimaryPilotFingerprint, "Blocked candidate cannot become primary.");
  check(primary.currentRevisionNumber === 1 && primary.currentRevisionHash.length === 64, "Primary current revision is exact.");
  check(primary?.proposedRevision?.proposedRevisionNumber === 2, "Proposed revision number is two.");
  check(primary?.proposedRevision?.proposedRevisionSource === "HUMAN", "Proposed revision source is HUMAN.");
  check(primary?.proposedRevision?.proposedFinalStatus === "IN_REVIEW", "Proposed final status is IN_REVIEW.");
  check(primary?.proposedRevision?.contentScore === null, "Content score remains null.");
  check(primary?.proposedRevision?.uniquenessScore === null, "Uniqueness score remains null.");
  check(primary?.proposedRevision?.qualityEvaluation === "PENDING_REMEASUREMENT", "Quality remains pending remeasurement.");
  check(!JSON.stringify(first).includes("EditorialApproval"), "No approval is proposed.");
  check(!JSON.stringify(first).includes("EditorialPublication"), "No publication is proposed.");
  check(primary?.proposedRevision?.structuredMetadata.legacyServingPreserved === true, "Legacy serving is preserved.");
  check(primary?.proposedRevision?.structuredMetadata.slugChangeRequired === false, "Slug change is not required.");
  check(!JSON.stringify(first).includes("raw-service-item"), "Raw DB IDs are absent from the manifest.");
  check(!JSON.stringify(first).includes("editor@example.test"), "Email is absent from the manifest.");
  check(!JSON.stringify(first).includes("postgresql://"), "Credentials and database URLs are absent.");
  check(!/Yargıtay\s+\d/.test(primary?.proposedRevision?.content ?? ""), "No fabricated court decision number is present.");
  check(!/\b\d+\.?\s*madde\b/i.test(primary?.proposedRevision?.content ?? ""), "No fabricated statutory article is present.");
  check(!/(?:kesin kazan|garanti sonu[cç]|en iyi avukat)/i.test(primary?.proposedRevision?.content ?? ""), "No outcome guarantee is present.");
  check(!analysisSource.includes("contentScore: 100") && !analysisSource.includes("uniquenessScore: 100"), "Scores are not hardcoded to 100.");
  check(duplicateWordRatio(primary?.proposedRevision?.content ?? "") < 0.18, "Keyword stuffing is not present.");
  check(countOccurrences(primary?.proposedRevision?.content ?? "", "Randevu talebi") + countOccurrences(primary?.proposedRevision?.content ?? "", "Ön görüşme formu") <= 2, "The draft has at most two CTA lines.");
  check(countHeading(primary?.proposedRevision?.content ?? "", 1) === 1 && countHeading(primary?.proposedRevision?.content ?? "", 2) >= 5, "H1/H2 hierarchy is present.");
  check((primary?.proposedRevision?.content ?? "").includes("genel bilgilendirme amacı"), "General information disclaimer is present.");
  check(primary?.revisionDiffPlan !== null && primary.revisionDiffPlan.addSections.length > 0, "Exact diff plan is present.");
  check(secondary.every((candidate) => candidate.revisionBlueprint.proposedHeadingStructure.length > 0), "Secondary blueprints are present.");
  check(calculatePilotRevisionManifestChecksum(first) === first.manifestChecksum, "Canonical checksum validates.");
  check(gitIgnored("var/editorial-pilot-revision-manifest-v1.json"), "Real manifest path is Git-ignored.");
  check(stagingSource.includes("assert.deepEqual(after, before") && stagingSource.includes("writes: 0"), "Pre/post staging writes are asserted as zero.");
  check(typesSource.includes("writeOperationsPerformed: 0") && typesSource.includes("externalAICallsPerformed: 0"), "Manifest records zero writes and external AI calls.");
  check(stagingSource.includes("REPEATABLE READ READ ONLY") && stagingSource.includes("transaction_read_only"), "Repeatable-read read-only snapshot is enforced.");
  check(stagingSource.includes("finally") && stagingSource.includes("$disconnect"), "Staging connection cleanup is guaranteed.");
  check(packageSource.includes("test:editorial:pilot-revision-manifest") && packageSource.includes("test:staging:editorial:pilot-revision-analysis"), "Package scripts are registered.");
  check(primary?.proposedRevision?.provisionalEvaluation.evaluationStatus === "PROVISIONAL_LOCAL_EVALUATION", "Provisional evaluation is labeled.");
  check(primary?.proposedRevision?.provisionalEvaluation.lawyerReviewRequired === true, "Lawyer review remains mandatory.");
  check(first.writeOperationsPerformed === 0 && first.externalAICallsPerformed === 0, "Manifest records no write or provider call.");
  check(primary?.sourceAdequacy === "SUFFICIENT", "Primary source adequacy is sufficient.");
  check(primary?.legalRiskLevel === "LOW" || primary?.legalRiskLevel === "MEDIUM", "Primary legal risk is manageable.");
  check((primary?.proposedRevision?.sourceReferences.length ?? 0) > 0, "Primary draft contains source references.");
  check(first.candidates.every((candidate) => candidate.revisionBlueprint.proposedPilotOrder === candidate.rank), "Blueprint order matches deterministic rank.");
  check(first.selectedPrimaryPilotFingerprint === primary?.itemIdentityFingerprint, "Primary fingerprint matches selected manifest field.");
  check(first.sourceSnapshotFingerprint === second.sourceSnapshotFingerprint, "Source snapshot fingerprint is deterministic.");

  validatePilotRevisionManifestSafety(first, inputs.flatMap((input) => [input.rawItemId, input.rawRevisionId, input.target.rawTargetId]));
  console.log(JSON.stringify({ status: "pass", checks, candidateCount: first.candidateCount, representedFamilies: new Set(first.candidates.map((candidate) => candidate.contentFamily)).size }, null, 2));
}

function manifestInput(inputs: readonly PilotRevisionAnalysisInput[], generatedAt: Date) {
  return {
    generatedAt,
    environment: "staging" as const,
    projectFingerprint: "d895b635c25f",
    postgresMajor: 17 as const,
    appliedMigrationCount: 6,
    editorialBaselineFingerprint: "b".repeat(64),
    inputs,
    candidateCount: 5
  };
}

function syntheticInputs(): PilotRevisionAnalysisInput[] {
  return [
    syntheticInput("SERVICE_AREA", "service", { structured: true, length: 1800 }),
    syntheticInput("ARTICLE", "article", { structured: false, length: 1500 }),
    syntheticInput("PROGRAMMATIC_LANDING", "landing", { structured: true, length: 1300 }),
    syntheticInput("FAQ", "faq", { structured: true, length: 450 }),
    syntheticInput("GLOSSARY_TERM", "glossary", { structured: false, length: 650 }),
    syntheticInput("ARTICLE", "blocked", { structured: false, length: 900, unsafe: true })
  ];
}

function syntheticInput(
  family: EditorialContentFamily,
  suffix: string,
  options: { structured: boolean; length: number; unsafe?: boolean }
): PilotRevisionAnalysisInput {
  const paragraph = "Somut olayın özellikleri, mevcut belgeler ve usul şartları birlikte değerlendirilmelidir. Bu açıklama genel bilgi sağlar ve dosyaya özgü hukuki incelemenin yerini tutmaz. ";
  const content = options.unsafe
    ? `${paragraph.repeat(6)} Kesin kazanırsınız ve garanti sonuç elde edilir.`
    : paragraph.repeat(Math.ceil(options.length / paragraph.length));
  const rawItemId = `raw-${suffix}-item`;
  const rawRevisionId = `raw-${suffix}-revision`;
  return {
    rawItemId,
    rawRevisionId,
    contentFamily: family,
    workflowStatus: "IN_REVIEW",
    itemVersion: 1,
    currentRevisionNumber: 1,
    revisionNumber: 1,
    revisionSource: "IMPORT",
    title: `Sentetik ${family} Başlığı`,
    summary: "Konuya ilişkin süreç, belge ve risk başlıklarını açıklayan sentetik test özeti.",
    content,
    structuredMetadata: { importedFor: "legal_reapproval" },
    contentScore: family === "PROGRAMMATIC_LANDING" ? 72 : null,
    uniquenessScore: family === "PROGRAMMATIC_LANDING" ? 64 : null,
    contentHash: hash(`${family}:${content}`),
    updatedAt: new Date("2026-07-20T00:00:00.000Z"),
    approvalCount: 0,
    publicationCount: 0,
    target: {
      rawTargetId: `raw-${suffix}-target`,
      targetType: targetType(family),
      targetFamily: family,
      targetExists: true,
      legacyServingActive: true,
      slugPresent: true,
      canonicalPresent: true,
      seoTitle: `Sentetik ${family} SEO`,
      seoDescription: "Sentetik ve kişisel veri içermeyen meta açıklaması.",
      processSteps: options.structured ? ["Belge incelemesi", "Hukuki değerlendirme", "Usul planlaması"] : [],
      requiredDocuments: options.structured ? ["İşlem belgesi", "Yazışmalar", "Başvuru kayıtları"] : [],
      faqs: options.structured ? [{ question: "Süreç nasıl değerlendirilir?", answer: "Somut olay ve belgeler birlikte incelenir." }] : [],
      localContext: family === "PROGRAMMATIC_LANDING" ? ["Sentetik yerel bağlam"] : [],
      examples: family === "PROGRAMMATIC_LANDING" ? ["Sentetik örnek senaryo"] : [],
      internalLinks: ["/sentetik-ilgili-sayfa"],
      updatedAt: new Date("2026-07-20T00:00:00.000Z")
    },
    knowledgeReferences: [{
      rawId: `raw-${suffix}-knowledge`,
      title: `Sentetik ${family} kaynak belgesi`,
      summary: "Somut olay, belge ve usul değerlendirmesi için sentetik kaynak özeti.",
      content: paragraph.repeat(8),
      sourceType: "LAW",
      sourceName: "Sentetik Resmi Kaynak",
      authority: "Sentetik Kurum",
      version: "v1",
      confidenceScore: 90,
      isPublished: true,
      aiUsable: true,
      seoUsable: true,
      ragUsable: true,
      deletedAt: null
    }]
  };
}

function targetType(family: EditorialContentFamily) {
  const map: Partial<Record<EditorialContentFamily, string>> = {
    SERVICE_AREA: "ServiceArea",
    ARTICLE: "Article",
    PROGRAMMATIC_LANDING: "CityServiceLanding",
    FAQ: "FAQ",
    GLOSSARY_TERM: "GlossaryTerm"
  };
  return map[family] ?? "KnowledgeDocument";
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function read(path: string) {
  return readFileSync(path, "utf8");
}

function gitIgnored(path: string) {
  try {
    execFileSync("git", ["check-ignore", "-q", path], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function countHeading(content: string, level: number) {
  const prefix = "#".repeat(level);
  return content.split(/\r?\n/).filter((line) => line.startsWith(`${prefix} `) && !line.startsWith(`${prefix}#`)).length;
}

function countOccurrences(value: string, needle: string) {
  return value.split(needle).length - 1;
}

function duplicateWordRatio(content: string) {
  const words = content.toLocaleLowerCase("tr-TR").split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 6);
  if (words.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  const excessive = [...counts.values()].reduce((sum, count) => sum + Math.max(0, count - 12), 0);
  return excessive / words.length;
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

main();
