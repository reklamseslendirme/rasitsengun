import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import { semanticScoresForHybridFixture } from "../tests/fixtures/rag-hybrid-semantic-adapter";
import { excludedRagQualityChunkIds, ragQualityCandidates } from "../tests/fixtures/rag-quality-corpus";
import { ragQualityQueryCases } from "../tests/fixtures/rag-quality-queries";
import { safeCosineSimilarity } from "../lib/ai/vector-utils";
import type { LegalKnowledgeRetrievalResult, LegalRetrievalConfig } from "../lib/ai/retrieval";

type ModuleLoader = {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};

type CaseEvaluation = {
  id: string;
  shouldFindSources: boolean;
  status: LegalKnowledgeRetrievalResult["status"];
  sourceIds: string[];
  documentIds: string[];
  expectedSourceIds: string[];
  expectedTopSourceId: string | null;
  recallAt1: boolean;
  recallAt3: boolean;
  recallAt5: boolean;
  reciprocalRank: number;
  topSourceCorrect: boolean;
  leakedExcludedSources: string[];
  durationMs: number;
};

type MetricReport = {
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  mrr: number;
  noSourceAccuracy: number;
  topSourceAccuracy: number;
  duplicateChunkRatio: number;
  averageSourceCount: number;
  averageDurationMs: number;
  excludedSourceLeakCount: number;
};

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => {
  if (request === "server-only") return {};
  return originalLoad(request, parent, isMain);
};

async function main() {
  const retrievalModule = await import("../lib/ai/retrieval");
  const hybridModule = await import("../lib/ai/hybrid-retrieval");
  const { retrieveLegalKnowledgeFromCandidates, LEGAL_RETRIEVAL_CONFIG } = retrievalModule;
  const { retrieveHybridLegalKnowledgeFromCandidates } = hybridModule;

  const qualityConfig = {
    ...LEGAL_RETRIEVAL_CONFIG,
    maxResults: 5
  };

  const lexical = evaluate("Lexical", (testCase) => retrieveLegalKnowledgeFromCandidates({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    config: qualityConfig
  }));

  const hybrid = evaluate("Hybrid test mode", (testCase) => retrieveHybridLegalKnowledgeFromCandidates({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    semanticScores: semanticScoresForHybridFixture(testCase, ragQualityCandidates),
    config: qualityConfig,
    embeddingModel: "synthetic-fixture-signal",
    embeddingProviderConfigured: false
  }));

  const deterministic = JSON.stringify(hybrid.cases.map((testCase) => testCase.sourceIds)) ===
    JSON.stringify(evaluate("Hybrid deterministic check", (testCase) => retrieveHybridLegalKnowledgeFromCandidates({
      category: testCase.category,
      message: testCase.query,
      candidates: ragQualityCandidates,
      semanticScores: semanticScoresForHybridFixture(testCase, ragQualityCandidates),
      config: qualityConfig,
      embeddingModel: "synthetic-fixture-signal",
      embeddingProviderConfigured: false
    })).cases.map((testCase) => testCase.sourceIds));

  const fallbackIntact = ragQualityQueryCases.every((testCase) => {
    const lexicalResult = retrieveLegalKnowledgeFromCandidates({
      category: testCase.category,
      message: testCase.query,
      candidates: ragQualityCandidates,
      config: qualityConfig
    });
    const fallbackResult = retrieveHybridLegalKnowledgeFromCandidates({
      category: testCase.category,
      message: testCase.query,
      candidates: ragQualityCandidates,
      semanticScores: new Map(),
      config: qualityConfig
    });
    return JSON.stringify(lexicalResult.sources.map((source) => source.chunkId)) ===
      JSON.stringify(fallbackResult.sources.map((source) => source.chunkId));
  });

  const invalidSemanticFallback = testInvalidSemanticScoreFallback(retrieveLegalKnowledgeFromCandidates, retrieveHybridLegalKnowledgeFromCandidates, qualityConfig);
  const vectorErrorsIgnored = safeCosineSimilarity([1, 0], [Number.NaN, 0], 2) === null &&
    safeCosineSimilarity([1, 0], [1, 0, 0], 2) === null;

  printComparison(lexical.metrics, hybrid.metrics);
  const gates = qualityGates({
    lexical: lexical.metrics,
    hybrid: hybrid.metrics,
    deterministic,
    fallbackIntact,
    invalidSemanticFallback,
    vectorErrorsIgnored
  });

  console.log("");
  console.log("Hybrid quality gates");
  for (const gate of gates) {
    console.log(`- ${gate.pass ? "PASS" : "FAIL"} ${gate.label} (actual: ${gate.actual})`);
  }

  const failedGates = gates.filter((gate) => !gate.pass);
  if (failedGates.length) {
    console.error("\nHybrid RAG quality gates failed:");
    for (const gate of failedGates) {
      console.error(`- ${gate.label}: ${gate.actual}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log("\nHybrid RAG quality gates passed.");
}

function evaluate(label: string, retrieve: (testCase: typeof ragQualityQueryCases[number]) => LegalKnowledgeRetrievalResult) {
  const startedAt = performance.now();
  const cases = ragQualityQueryCases.map((testCase): CaseEvaluation => {
    const retrievalStartedAt = performance.now();
    const retrieval = retrieve(testCase);
    const durationMs = performance.now() - retrievalStartedAt;
    const sourceIds = retrieval.sources.map((source) => source.chunkId);
    const documentIds = retrieval.sources.map((source) => source.documentId);

    return {
      id: testCase.id,
      shouldFindSources: testCase.shouldFindSources,
      status: retrieval.status,
      sourceIds,
      documentIds,
      expectedSourceIds: testCase.expectedSourceIds,
      expectedTopSourceId: testCase.expectedTopSourceId,
      recallAt1: hitAt(sourceIds, testCase.expectedSourceIds, 1),
      recallAt3: hitAt(sourceIds, testCase.expectedSourceIds, 3),
      recallAt5: hitAt(sourceIds, testCase.expectedSourceIds, 5),
      reciprocalRank: reciprocalRank(sourceIds, testCase.expectedSourceIds),
      topSourceCorrect: testCase.expectedTopSourceId ? sourceIds[0] === testCase.expectedTopSourceId : retrieval.status === "NO_SOURCES",
      leakedExcludedSources: sourceIds.filter((sourceId) => excludedRagQualityChunkIds.includes(sourceId)),
      durationMs
    };
  });
  const metrics = buildMetrics(cases);
  console.log(`${label} evaluated in ${(performance.now() - startedAt).toFixed(2)} ms.`);
  return { cases, metrics };
}

function buildMetrics(cases: CaseEvaluation[]): MetricReport {
  const answerable = cases.filter((testCase) => testCase.shouldFindSources);
  const unanswerable = cases.filter((testCase) => !testCase.shouldFindSources);
  const topEvaluated = answerable.filter((testCase) => testCase.expectedTopSourceId);
  const returnedSourceCount = cases.reduce((sum, testCase) => sum + testCase.sourceIds.length, 0);
  const duplicateChunkCount = cases.reduce((sum, testCase) => sum + duplicateDocumentChunkCount(testCase.documentIds), 0);

  return {
    recallAt1: average(answerable.map((testCase) => testCase.recallAt1)),
    recallAt3: average(answerable.map((testCase) => testCase.recallAt3)),
    recallAt5: average(answerable.map((testCase) => testCase.recallAt5)),
    mrr: numericAverage(answerable.map((testCase) => testCase.reciprocalRank)),
    noSourceAccuracy: average(unanswerable.map((testCase) => testCase.status === "NO_SOURCES")),
    topSourceAccuracy: average(topEvaluated.map((testCase) => testCase.topSourceCorrect)),
    duplicateChunkRatio: returnedSourceCount ? duplicateChunkCount / returnedSourceCount : 0,
    averageSourceCount: cases.length ? returnedSourceCount / cases.length : 0,
    averageDurationMs: numericAverage(cases.map((testCase) => testCase.durationMs)),
    excludedSourceLeakCount: cases.reduce((sum, testCase) => sum + testCase.leakedExcludedSources.length, 0)
  };
}

function testInvalidSemanticScoreFallback(
  retrieveLegalKnowledgeFromCandidates: typeof import("../lib/ai/retrieval").retrieveLegalKnowledgeFromCandidates,
  retrieveHybridLegalKnowledgeFromCandidates: typeof import("../lib/ai/hybrid-retrieval").retrieveHybridLegalKnowledgeFromCandidates,
  qualityConfig: LegalRetrievalConfig
) {
  const testCase = ragQualityQueryCases[0];
  const invalidScores = new Map<string, number>([
    [testCase.expectedTopSourceId ?? "", Number.NaN],
    ["src_tebligat_sure_riski", Number.POSITIVE_INFINITY]
  ]);
  const lexicalResult = retrieveLegalKnowledgeFromCandidates({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    config: qualityConfig
  });
  const hybridResult = retrieveHybridLegalKnowledgeFromCandidates({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    semanticScores: invalidScores,
    config: qualityConfig
  });

  return JSON.stringify(lexicalResult.sources.map((source) => source.chunkId)) ===
    JSON.stringify(hybridResult.sources.map((source) => source.chunkId));
}

function qualityGates(input: {
  lexical: MetricReport;
  hybrid: MetricReport;
  deterministic: boolean;
  fallbackIntact: boolean;
  invalidSemanticFallback: boolean;
  vectorErrorsIgnored: boolean;
}) {
  return [
    { label: "Hybrid Recall@5 >= lexical Recall@5", pass: input.hybrid.recallAt5 >= input.lexical.recallAt5, actual: `${percent(input.hybrid.recallAt5)} vs ${percent(input.lexical.recallAt5)}` },
    { label: "Hybrid NO_SOURCES accuracy = 100%", pass: input.hybrid.noSourceAccuracy === 1, actual: percent(input.hybrid.noSourceAccuracy) },
    { label: "Excluded fixture leakage = 0", pass: input.hybrid.excludedSourceLeakCount === 0, actual: String(input.hybrid.excludedSourceLeakCount) },
    { label: "Top source accuracy improves by >= 5 points", pass: input.hybrid.topSourceAccuracy >= input.lexical.topSourceAccuracy + 0.05, actual: `${percent(input.hybrid.topSourceAccuracy)} vs ${percent(input.lexical.topSourceAccuracy)}` },
    { label: "Duplicate chunk ratio improves by >= 10 points", pass: input.hybrid.duplicateChunkRatio <= input.lexical.duplicateChunkRatio - 0.1, actual: `${percent(input.hybrid.duplicateChunkRatio)} vs ${percent(input.lexical.duplicateChunkRatio)}` },
    { label: "Hybrid results deterministic", pass: input.deterministic, actual: String(input.deterministic) },
    { label: "Missing semantic scores preserve lexical fallback", pass: input.fallbackIntact, actual: String(input.fallbackIntact) },
    { label: "Invalid semantic scores preserve fallback", pass: input.invalidSemanticFallback, actual: String(input.invalidSemanticFallback) },
    { label: "Vector validation errors are safely ignored", pass: input.vectorErrorsIgnored, actual: String(input.vectorErrorsIgnored) }
  ];
}

function printComparison(lexical: MetricReport, hybrid: MetricReport) {
  console.log("");
  console.log("RAG Hybrid Evaluation");
  console.log("=====================");
  console.log(`Cases: ${ragQualityQueryCases.length}`);
  console.log("");
  console.log("Lexical");
  printMetrics(lexical);
  console.log("");
  console.log("Hybrid test mode");
  printMetrics(hybrid);
  console.log("");
  console.log("Delta");
  console.log(`- Recall@1: ${delta(hybrid.recallAt1, lexical.recallAt1)}`);
  console.log(`- Recall@3: ${delta(hybrid.recallAt3, lexical.recallAt3)}`);
  console.log(`- Recall@5: ${delta(hybrid.recallAt5, lexical.recallAt5)}`);
  console.log(`- MRR: ${(hybrid.mrr - lexical.mrr).toFixed(3)}`);
  console.log(`- Top source accuracy: ${delta(hybrid.topSourceAccuracy, lexical.topSourceAccuracy)}`);
  console.log(`- Duplicate chunk ratio: ${delta(hybrid.duplicateChunkRatio, lexical.duplicateChunkRatio)}`);
}

function printMetrics(metrics: MetricReport) {
  console.log(`- Recall@1: ${percent(metrics.recallAt1)}`);
  console.log(`- Recall@3: ${percent(metrics.recallAt3)}`);
  console.log(`- Recall@5: ${percent(metrics.recallAt5)}`);
  console.log(`- MRR: ${metrics.mrr.toFixed(3)}`);
  console.log(`- NO_SOURCES accuracy: ${percent(metrics.noSourceAccuracy)}`);
  console.log(`- Top source accuracy: ${percent(metrics.topSourceAccuracy)}`);
  console.log(`- Duplicate same-document chunk ratio: ${percent(metrics.duplicateChunkRatio)}`);
  console.log(`- Average returned sources: ${metrics.averageSourceCount.toFixed(2)}`);
  console.log(`- Average retrieval duration: ${metrics.averageDurationMs.toFixed(2)} ms`);
  console.log(`- Excluded fixture leakage: ${metrics.excludedSourceLeakCount}`);
}

function hitAt(sourceIds: string[], expectedSourceIds: string[], k: number) {
  if (!expectedSourceIds.length) return false;
  const topK = new Set(sourceIds.slice(0, k));
  return expectedSourceIds.some((expectedSourceId) => topK.has(expectedSourceId));
}

function reciprocalRank(sourceIds: string[], expectedSourceIds: string[]) {
  if (!expectedSourceIds.length) return 0;
  const rank = sourceIds.findIndex((sourceId) => expectedSourceIds.includes(sourceId));
  return rank >= 0 ? 1 / (rank + 1) : 0;
}

function duplicateDocumentChunkCount(documentIds: string[]) {
  const seen = new Set<string>();
  let duplicates = 0;
  for (const documentId of documentIds) {
    if (seen.has(documentId)) {
      duplicates += 1;
    } else {
      seen.add(documentId);
    }
  }
  return duplicates;
}

function average(values: boolean[]) {
  return values.length ? values.filter(Boolean).length / values.length : 1;
}

function numericAverage(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function delta(current: number, previous: number) {
  const value = current - previous;
  const sign = value > 0 ? "+" : "";
  return `${sign}${percent(value)}`;
}

main().catch((error: unknown) => {
  if (error instanceof assert.AssertionError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});
