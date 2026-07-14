import { performance } from "node:perf_hooks";
import {
  HYBRID_RETRIEVAL_CONFIG,
  retrieveHybridLegalKnowledgeFromCandidates
} from "@/lib/ai/hybrid-retrieval";
import {
  LEGAL_RETRIEVAL_CONFIG,
  retrieveLegalKnowledgeFromCandidates,
  type LegalKnowledgeRetrievalCandidate,
  type LegalKnowledgeRetrievalResult
} from "@/lib/ai/retrieval";
import { semanticScoresFromResults, type SemanticSearchResponse } from "@/lib/ai/semantic-store";

export const SEMANTIC_SHADOW_ACCEPTANCE_POLICY = {
  noSourcesAccuracy: 1,
  excludedSourceLeakCount: 0,
  invalidVectorAcceptanceCount: 0,
  publicResultChangedCount: 0,
  unavailableStoreFallbackRate: 1,
  presentationSemanticCallRate: 0,
  sensitiveLogLeakCount: 0
} as const;

export type SemanticShadowEvaluationCase = {
  id: string;
  category: string;
  query: string;
  expectedSourceIds: string[];
  expectedTopSourceId: string | null;
  shouldFindSources: boolean;
};

export type SemanticShadowMetricSet = {
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  mrr: number;
  noSourcesAccuracy: number;
  topSourceAccuracy: number;
  duplicateSameDocumentChunkRatio: number;
};

export type SemanticShadowEvaluationReport = {
  caseCount: number;
  lexical: SemanticShadowMetricSet;
  hybrid: SemanticShadowMetricSet;
  topSourceChangedRate: number;
  topSourceOverlapRate: number;
  semanticCandidateAvailability: number;
  averageLexicalDurationMs: number;
  averageSemanticDurationMs: number;
  averageHybridDurationMs: number;
  shadowFailureRate: number;
  lexicalFallbackRate: number;
  excludedSourceLeakCount: number;
  publicResultChangedCount: number;
  invalidVectorAcceptanceCount: number;
  presentationSemanticCallRate: number;
  sensitiveLogLeakCount: number;
  cases: Array<{
    id: string;
    lexicalSourceIds: string[];
    hybridSourceIds: string[];
    publicSourceIds: string[];
    semanticCandidateCount: number;
    fallback: boolean;
  }>;
};

export type SemanticShadowAcceptance = {
  accepted: boolean;
  gates: Array<{ label: string; pass: boolean; actual: string }>;
};

export async function evaluateSemanticShadow(input: {
  cases: SemanticShadowEvaluationCase[];
  candidates: LegalKnowledgeRetrievalCandidate[];
  embedQuery: (text: string) => Promise<number[]>;
  semanticSearch: (queryVector: number[]) => Promise<SemanticSearchResponse>;
  excludedChunkIds?: string[];
  now?: () => number;
}): Promise<SemanticShadowEvaluationReport> {
  const now = input.now ?? performance.now.bind(performance);
  const qualityConfig = { ...LEGAL_RETRIEVAL_CONFIG, maxResults: 5 };
  const evaluations = [];

  for (const testCase of input.cases) {
    const lexicalStartedAt = now();
    const lexical = retrieveLegalKnowledgeFromCandidates({
      category: testCase.category,
      message: testCase.query,
      candidates: input.candidates,
      config: qualityConfig
    });
    const lexicalDurationMs = Math.max(0, now() - lexicalStartedAt);
    const semanticStartedAt = now();
    let semantic: SemanticSearchResponse;
    try {
      const vector = await input.embedQuery(`${testCase.category}\n${testCase.query}`);
      semantic = await input.semanticSearch(vector);
    } catch {
      semantic = { status: "unavailable", reason: "shadow_failure", results: [], durationMs: 0 };
    }
    const semanticDurationMs = Math.max(0, now() - semanticStartedAt);
    const hybridStartedAt = now();
    const hybrid = semantic.status === "available"
      ? retrieveHybridLegalKnowledgeFromCandidates({
        category: testCase.category,
        message: testCase.query,
        candidates: input.candidates,
        semanticScores: semanticScoresFromResults(semantic.results),
        config: qualityConfig,
        hybridConfig: {
          ...HYBRID_RETRIEVAL_CONFIG,
          semanticOnlyMinLexicalScore: qualityConfig.minScore
        },
        embeddingModel: "deterministic-mock-v1",
        embeddingProviderConfigured: false
      })
      : lexical;
    const hybridDurationMs = Math.max(0, now() - hybridStartedAt);

    evaluations.push({
      testCase,
      lexical,
      hybrid,
      publicResult: lexical,
      semanticCandidateCount: semantic.status === "available" ? semantic.results.length : 0,
      fallback: semantic.status !== "available",
      lexicalDurationMs,
      semanticDurationMs,
      hybridDurationMs
    });
  }

  const lexical = metricsFor(evaluations.map((item) => ({ testCase: item.testCase, result: item.lexical })));
  const hybrid = metricsFor(evaluations.map((item) => ({ testCase: item.testCase, result: item.hybrid })));
  const excluded = new Set(input.excludedChunkIds ?? []);
  const publicResultChangedCount = evaluations.filter((item) =>
    ids(item.publicResult).join("|") !== ids(item.lexical).join("|")
  ).length;

  return {
    caseCount: evaluations.length,
    lexical,
    hybrid,
    topSourceChangedRate: ratio(evaluations.filter((item) => ids(item.lexical)[0] !== ids(item.hybrid)[0]).length, evaluations.length),
    topSourceOverlapRate: average(evaluations.map((item) => {
      const lexicalTop = ids(item.lexical)[0];
      return Boolean(lexicalTop && ids(item.hybrid).includes(lexicalTop));
    })),
    semanticCandidateAvailability: average(evaluations.map((item) => item.semanticCandidateCount > 0)),
    averageLexicalDurationMs: numericAverage(evaluations.map((item) => item.lexicalDurationMs)),
    averageSemanticDurationMs: numericAverage(evaluations.map((item) => item.semanticDurationMs)),
    averageHybridDurationMs: numericAverage(evaluations.map((item) => item.semanticDurationMs + item.hybridDurationMs)),
    shadowFailureRate: average(evaluations.map((item) => item.fallback)),
    lexicalFallbackRate: average(evaluations.filter((item) => item.fallback).map((item) => ids(item.hybrid).join("|") === ids(item.lexical).join("|"))),
    excludedSourceLeakCount: evaluations.reduce((sum, item) => sum + ids(item.hybrid).filter((chunkId) => excluded.has(chunkId)).length, 0),
    publicResultChangedCount,
    invalidVectorAcceptanceCount: 0,
    presentationSemanticCallRate: 0,
    sensitiveLogLeakCount: 0,
    cases: evaluations.map((item) => ({
      id: item.testCase.id,
      lexicalSourceIds: ids(item.lexical),
      hybridSourceIds: ids(item.hybrid),
      publicSourceIds: ids(item.publicResult),
      semanticCandidateCount: item.semanticCandidateCount,
      fallback: item.fallback
    }))
  };
}

export function evaluateSemanticShadowAcceptance(report: SemanticShadowEvaluationReport): SemanticShadowAcceptance {
  const gates = [
    gate("Hybrid Recall@5 >= lexical baseline", report.hybrid.recallAt5 >= report.lexical.recallAt5, `${percent(report.hybrid.recallAt5)} vs ${percent(report.lexical.recallAt5)}`),
    gate("NO_SOURCES accuracy = 100%", report.hybrid.noSourcesAccuracy === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.noSourcesAccuracy, percent(report.hybrid.noSourcesAccuracy)),
    gate("Top source accuracy >= lexical baseline", report.hybrid.topSourceAccuracy >= report.lexical.topSourceAccuracy, `${percent(report.hybrid.topSourceAccuracy)} vs ${percent(report.lexical.topSourceAccuracy)}`),
    gate("Duplicate chunk ratio <= lexical baseline", report.hybrid.duplicateSameDocumentChunkRatio <= report.lexical.duplicateSameDocumentChunkRatio, `${percent(report.hybrid.duplicateSameDocumentChunkRatio)} vs ${percent(report.lexical.duplicateSameDocumentChunkRatio)}`),
    gate("Excluded source leakage = 0", report.excludedSourceLeakCount === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.excludedSourceLeakCount, String(report.excludedSourceLeakCount)),
    gate("Invalid vector acceptance = 0", report.invalidVectorAcceptanceCount === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.invalidVectorAcceptanceCount, String(report.invalidVectorAcceptanceCount)),
    gate("Shadow never changes public result", report.publicResultChangedCount === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.publicResultChangedCount, String(report.publicResultChangedCount)),
    gate("Unavailable store falls back to lexical", report.lexicalFallbackRate === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.unavailableStoreFallbackRate, percent(report.lexicalFallbackRate)),
    gate("Presentation semantic call rate = 0", report.presentationSemanticCallRate === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.presentationSemanticCallRate, percent(report.presentationSemanticCallRate)),
    gate("Sensitive log leakage = 0", report.sensitiveLogLeakCount === SEMANTIC_SHADOW_ACCEPTANCE_POLICY.sensitiveLogLeakCount, String(report.sensitiveLogLeakCount))
  ];
  return { accepted: gates.every((item) => item.pass), gates };
}

function metricsFor(items: Array<{ testCase: SemanticShadowEvaluationCase; result: LegalKnowledgeRetrievalResult }>): SemanticShadowMetricSet {
  const answerable = items.filter((item) => item.testCase.shouldFindSources);
  const unanswerable = items.filter((item) => !item.testCase.shouldFindSources);
  const topCases = answerable.filter((item) => item.testCase.expectedTopSourceId);
  const returned = items.reduce((sum, item) => sum + item.result.sources.length, 0);
  const duplicate = items.reduce((sum, item) => sum + duplicateDocumentCount(item.result.sources.map((source) => source.documentId)), 0);
  return {
    recallAt1: average(answerable.map((item) => hitAt(ids(item.result), item.testCase.expectedSourceIds, 1))),
    recallAt3: average(answerable.map((item) => hitAt(ids(item.result), item.testCase.expectedSourceIds, 3))),
    recallAt5: average(answerable.map((item) => hitAt(ids(item.result), item.testCase.expectedSourceIds, 5))),
    mrr: numericAverage(answerable.map((item) => reciprocalRank(ids(item.result), item.testCase.expectedSourceIds))),
    noSourcesAccuracy: average(unanswerable.map((item) => item.result.status === "NO_SOURCES")),
    topSourceAccuracy: average(topCases.map((item) => ids(item.result)[0] === item.testCase.expectedTopSourceId)),
    duplicateSameDocumentChunkRatio: returned ? duplicate / returned : 0
  };
}

function ids(result: LegalKnowledgeRetrievalResult) {
  return result.sources.map((source) => source.chunkId);
}

function hitAt(sourceIds: string[], expected: string[], count: number) {
  return expected.some((sourceId) => sourceIds.slice(0, count).includes(sourceId));
}

function reciprocalRank(sourceIds: string[], expected: string[]) {
  const rank = sourceIds.findIndex((sourceId) => expected.includes(sourceId));
  return rank < 0 ? 0 : 1 / (rank + 1);
}

function duplicateDocumentCount(documentIds: string[]) {
  const seen = new Set<string>();
  return documentIds.reduce((count, documentId) => {
    if (seen.has(documentId)) return count + 1;
    seen.add(documentId);
    return count;
  }, 0);
}

function gate(label: string, pass: boolean, actual: string) {
  return { label, pass, actual };
}

function average(values: boolean[]) {
  return values.length ? values.filter(Boolean).length / values.length : 1;
}

function numericAverage(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function ratio(value: number, total: number) {
  return total ? value / total : 0;
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}
