import {
  emptyResult,
  excerptForTerms,
  formatSourceContext,
  importantTerms,
  isEligibleCandidate,
  LEGAL_RETRIEVAL_CONFIG,
  retrieveLegalKnowledgeFromCandidates,
  scoreLegalKnowledgeCandidate,
  sourceFromCandidate,
  type LegalKnowledgeRetrievalCandidate,
  type LegalKnowledgeRetrievalResult,
  type LegalRetrievalConfig,
  type LegalRetrievalMetadata
} from "@/lib/ai/retrieval";

export const HYBRID_RETRIEVAL_CONFIG = {
  lexicalWeight: 0.58,
  semanticWeight: 0.42,
  semanticMinScore: 0.42,
  semanticOnlyMinLexicalScore: 3,
  maxChunksPerDocument: 2,
  strongSecondChunkTolerance: 0.92,
  minDistinctDocumentsBeforeSecondChunk: 3
} satisfies HybridRetrievalConfig;

export type HybridRetrievalConfig = {
  lexicalWeight: number;
  semanticWeight: number;
  semanticMinScore: number;
  semanticOnlyMinLexicalScore: number;
  maxChunksPerDocument: number;
  strongSecondChunkTolerance: number;
  minDistinctDocumentsBeforeSecondChunk: number;
};

export type SemanticScoreProvider = Map<string, number> | ((candidate: LegalKnowledgeRetrievalCandidate) => number | null | undefined);

type RankedCandidate = {
  candidate: LegalKnowledgeRetrievalCandidate;
  lexicalScore: number;
  lexicalNormalized: number;
  semanticScore: number | null;
  combinedScore: number;
  rankingNote: string;
};

export function retrieveHybridLegalKnowledgeFromCandidates(input: {
  category: string;
  message: string;
  candidates: LegalKnowledgeRetrievalCandidate[];
  semanticScores?: SemanticScoreProvider;
  config?: LegalRetrievalConfig;
  hybridConfig?: HybridRetrievalConfig;
  embeddingModel?: string | null;
  embeddingProviderConfigured?: boolean;
}): LegalKnowledgeRetrievalResult {
  const config = input.config ?? LEGAL_RETRIEVAL_CONFIG;
  const hybridConfig = input.hybridConfig ?? HYBRID_RETRIEVAL_CONFIG;
  const queryTerms = importantTerms(`${input.category} ${input.message}`);
  if (!queryTerms.length) {
    return emptyResult(queryTerms, config, hybridMetadata({
      lexicalCandidateCount: 0,
      semanticCandidateCount: 0,
      embeddingModel: input.embeddingModel ?? null,
      embeddingProviderConfigured: Boolean(input.embeddingProviderConfigured),
      diversityApplied: false,
      hybridConfig
    }));
  }

  const eligible = input.candidates
    .filter(isEligibleCandidate)
    .sort((left, right) => left.documentId.localeCompare(right.documentId) || left.chunkIndex - right.chunkIndex || left.chunkId.localeCompare(right.chunkId))
    .slice(0, config.candidateLimit);

  const lexicalScored = eligible.map((candidate) => ({
    candidate,
    lexicalScore: scoreLegalKnowledgeCandidate({ queryTerms, candidate })
  }));
  const maxLexicalScore = Math.max(...lexicalScored.map((item) => item.lexicalScore), 0);
  const ranked = lexicalScored.flatMap((item): RankedCandidate[] => {
    const semanticScore = semanticScoreFor(item.candidate, input.semanticScores);
    const hasSemanticScore = semanticScore !== null;
    const lexicalEligible = item.lexicalScore >= config.minScore;
    const semanticEligible = hasSemanticScore &&
      semanticScore >= hybridConfig.semanticMinScore &&
      item.lexicalScore >= hybridConfig.semanticOnlyMinLexicalScore;

    if (!lexicalEligible && !semanticEligible) return [];

    const lexicalNormalized = maxLexicalScore ? item.lexicalScore / maxLexicalScore : 0;
    const semanticContribution = semanticScore ?? 0;
    const combinedScore = lexicalNormalized * hybridConfig.lexicalWeight + semanticContribution * hybridConfig.semanticWeight;

    return [{
      candidate: item.candidate,
      lexicalScore: item.lexicalScore,
      lexicalNormalized,
      semanticScore,
      combinedScore,
      rankingNote: hasSemanticScore ? "hybrid" : "lexical_fallback_candidate"
    }];
  });

  const semanticCandidateCount = ranked.filter((item) => item.semanticScore !== null).length;
  if (!semanticCandidateCount) {
    return retrieveLegalKnowledgeFromCandidates({
      category: input.category,
      message: input.message,
      candidates: input.candidates,
      config
    });
  }

  const sorted = ranked.sort(compareRankedCandidates);
  const diverse = selectDiverseCandidates(sorted, config.maxResults, hybridConfig);
  const selected = [];
  let contextCharacters = 0;

  for (const item of diverse) {
    const excerpt = excerptForTerms(item.candidate.content, queryTerms);
    const nextContextLength = contextCharacters + excerpt.length;
    if (selected.length && nextContextLength > config.maxContextCharacters) continue;

    selected.push(sourceFromCandidate(item.candidate, {
      excerpt,
      score: Math.round(item.combinedScore * 1000) / 10,
      lexicalScore: item.lexicalScore,
      semanticScore: item.semanticScore,
      combinedScore: Math.round(item.combinedScore * 10000) / 10000,
      retrievalMode: "hybrid",
      rankingNote: item.rankingNote
    }));
    contextCharacters = nextContextLength;
    if (selected.length >= config.maxResults) break;
  }

  const metadata = hybridMetadata({
    lexicalCandidateCount: ranked.filter((item) => item.lexicalScore >= config.minScore).length,
    semanticCandidateCount,
    embeddingModel: input.embeddingModel ?? null,
    embeddingProviderConfigured: Boolean(input.embeddingProviderConfigured),
    diversityApplied: true,
    hybridConfig
  });

  if (!selected.length) return emptyResult(queryTerms, config, metadata);

  return {
    status: "FOUND",
    queryTerms,
    sources: selected,
    context: selected.map(formatSourceContext).join("\n\n"),
    config,
    metadata
  };
}

export function selectDiverseCandidates(
  ranked: RankedCandidate[],
  maxResults: number,
  config: Pick<HybridRetrievalConfig, "maxChunksPerDocument" | "strongSecondChunkTolerance" | "minDistinctDocumentsBeforeSecondChunk">
) {
  const selected: RankedCandidate[] = [];
  const perDocument = new Map<string, number>();
  const bestByDocument = new Map<string, number>();

  for (const item of ranked) {
    if (!bestByDocument.has(item.candidate.documentId)) {
      bestByDocument.set(item.candidate.documentId, item.combinedScore);
    }
  }

  for (const item of ranked) {
    if (selected.length >= maxResults) break;
    if (perDocument.has(item.candidate.documentId)) continue;
    selected.push(item);
    perDocument.set(item.candidate.documentId, 1);
  }

  for (const item of ranked) {
    if (selected.length >= maxResults) break;
    if (selected.some((selectedItem) => selectedItem.candidate.chunkId === item.candidate.chunkId)) continue;

    const currentCount = perDocument.get(item.candidate.documentId) ?? 0;
    if (currentCount >= config.maxChunksPerDocument) continue;

    const distinctDocumentCount = perDocument.size;
    const bestDocumentScore = bestByDocument.get(item.candidate.documentId) ?? item.combinedScore;
    const strongSecondChunk = item.combinedScore >= bestDocumentScore * config.strongSecondChunkTolerance;
    if (currentCount > 0 && distinctDocumentCount >= config.minDistinctDocumentsBeforeSecondChunk && !strongSecondChunk) {
      continue;
    }

    selected.push(item);
    perDocument.set(item.candidate.documentId, currentCount + 1);
  }

  return selected.sort(compareRankedCandidates);
}

function compareRankedCandidates(left: RankedCandidate, right: RankedCandidate) {
  return right.combinedScore - left.combinedScore ||
    right.lexicalScore - left.lexicalScore ||
    (right.semanticScore ?? -1) - (left.semanticScore ?? -1) ||
    left.candidate.chunkIndex - right.candidate.chunkIndex ||
    left.candidate.documentId.localeCompare(right.candidate.documentId) ||
    left.candidate.chunkId.localeCompare(right.candidate.chunkId);
}

function semanticScoreFor(candidate: LegalKnowledgeRetrievalCandidate, semanticScores?: SemanticScoreProvider) {
  if (!semanticScores) return null;
  const score = semanticScores instanceof Map ? semanticScores.get(candidate.chunkId) : semanticScores(candidate);
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  return Math.min(Math.max(score, 0), 1);
}

function hybridMetadata(input: {
  lexicalCandidateCount: number;
  semanticCandidateCount: number;
  embeddingModel: string | null;
  embeddingProviderConfigured: boolean;
  diversityApplied: boolean;
  hybridConfig: Pick<HybridRetrievalConfig, "lexicalWeight" | "semanticWeight">;
}): LegalRetrievalMetadata {
  return {
    retrievalMode: "hybrid",
    lexicalCandidateCount: input.lexicalCandidateCount,
    semanticCandidateCount: input.semanticCandidateCount,
    embeddingProviderConfigured: input.embeddingProviderConfigured,
    embeddingProviderUsed: input.semanticCandidateCount > 0,
    embeddingModel: input.embeddingModel,
    hybridWeights: {
      lexical: input.hybridConfig.lexicalWeight,
      semantic: input.hybridConfig.semanticWeight
    },
    diversityApplied: input.diversityApplied
  };
}
