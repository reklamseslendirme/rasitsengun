import { embeddingConfigFromEnv } from "@/lib/ai/embedding-provider";
import { retrieveHybridLegalKnowledgeFromCandidates } from "@/lib/ai/hybrid-retrieval";
import { getRetrievalFeatureMode, type RetrievalFeatureMode } from "@/lib/ai/retrieval-mode";
import {
  readLegalKnowledgeCandidates,
  retrieveLegalKnowledgeFromCandidates,
  type LegalKnowledgeRetrievalCandidate,
  type LegalKnowledgeRetrievalResult,
  type LegalRetrievalConfig,
  type LegalRetrievalShadowMetadata
} from "@/lib/ai/retrieval";
import { semanticScoresFromResults, type SemanticStore } from "@/lib/ai/semantic-store";

export type SemanticShadowInput = {
  category: string;
  message: string;
  presentationMode?: boolean;
  mode?: RetrievalFeatureMode;
  candidates?: LegalKnowledgeRetrievalCandidate[];
  queryVector?: number[];
  provider?: string;
  model?: string;
  dimension?: number;
  config?: LegalRetrievalConfig;
};

export type SemanticShadowDependencies = {
  semanticStore?: SemanticStore;
  readCandidates?: () => Promise<LegalKnowledgeRetrievalCandidate[]>;
};

export async function retrieveLegalKnowledgeWithSemanticShadow(
  input: SemanticShadowInput,
  dependencies: SemanticShadowDependencies = {}
): Promise<LegalKnowledgeRetrievalResult> {
  const startedAt = Date.now();
  const candidates = input.candidates ?? await (dependencies.readCandidates ?? readLegalKnowledgeCandidates)();
  const lexical = retrieveLegalKnowledgeFromCandidates({
    category: input.category,
    message: input.message,
    candidates,
    config: input.config
  });

  const mode = input.mode ?? getRetrievalFeatureMode({ presentationMode: input.presentationMode });
  if (mode === "lexical" || input.presentationMode) {
    return {
      ...lexical,
      metadata: {
        ...lexical.metadata,
        retrievalMode: "lexical"
      }
    };
  }

  const embeddingConfig = embeddingConfigFromEnv();
  const provider = input.provider ?? embeddingConfig.provider;
  const model = input.model ?? embeddingConfig.model;
  const dimension = input.dimension ?? embeddingConfig.dimension;

  const fallback = (fallbackCategory: string, semanticStoreAvailable = false): LegalKnowledgeRetrievalResult => ({
    ...lexical,
    metadata: {
      ...lexical.metadata,
      retrievalMode: mode,
      semanticCandidateCount: 0,
      embeddingProviderConfigured: provider !== "none",
      embeddingProviderUsed: false,
      embeddingModel: model,
      shadow: buildShadowMetadata({
        lexical,
        shadowHybrid: null,
        attempted: true,
        available: false,
        semanticStoreAvailable,
        semanticCandidateCount: 0,
        durationMs: Date.now() - startedAt,
        fallbackCategory,
        provider,
        model,
        dimension,
        diversityApplied: false
      })
    }
  });

  if (!dependencies.semanticStore) return fallback("store_unavailable");
  if (!input.queryVector) return fallback("provider_unavailable");

  const readiness = await dependencies.semanticStore.readiness();
  if (!readiness.available) return fallback(readiness.reason, false);

  const semantic = await dependencies.semanticStore.searchByVector({
    queryVector: input.queryVector,
    provider,
    model,
    dimension,
    limit: input.config?.candidateLimit ?? 50,
    minSimilarity: 0
  });

  if (semantic.status !== "available") {
    return fallback(semantic.reason, false);
  }

  const hybrid = retrieveHybridLegalKnowledgeFromCandidates({
    category: input.category,
    message: input.message,
    candidates,
    semanticScores: semanticScoresFromResults(semantic.results),
    config: input.config,
    embeddingModel: model,
    embeddingProviderConfigured: provider !== "none"
  });

  const shadow = buildShadowMetadata({
    lexical,
    shadowHybrid: hybrid,
    attempted: true,
    available: true,
    semanticStoreAvailable: true,
    semanticCandidateCount: semantic.results.length,
    durationMs: Date.now() - startedAt,
    fallbackCategory: null,
    provider,
    model,
    dimension,
    diversityApplied: hybrid.metadata.diversityApplied
  });

  if (mode === "hybrid_shadow") {
    return {
      ...lexical,
      metadata: {
        ...lexical.metadata,
        retrievalMode: "hybrid_shadow",
        semanticCandidateCount: semantic.results.length,
        embeddingProviderConfigured: provider !== "none",
        embeddingProviderUsed: false,
        embeddingModel: model,
        diversityApplied: false,
        shadow
      }
    };
  }

  return {
    ...hybrid,
    metadata: {
      ...hybrid.metadata,
      retrievalMode: "hybrid_active",
      embeddingProviderUsed: true,
      shadow
    }
  };
}

function buildShadowMetadata(input: {
  lexical: LegalKnowledgeRetrievalResult;
  shadowHybrid: LegalKnowledgeRetrievalResult | null;
  attempted: boolean;
  available: boolean;
  semanticStoreAvailable: boolean;
  semanticCandidateCount: number;
  durationMs: number;
  fallbackCategory: string | null;
  provider: string | null;
  model: string | null;
  dimension: number | null;
  diversityApplied: boolean;
}): LegalRetrievalShadowMetadata {
  const lexicalTopSourceId = input.lexical.sources[0]?.chunkId ?? null;
  const shadowHybridTopSourceId = input.shadowHybrid?.sources[0]?.chunkId ?? null;
  const lexicalIds = new Set(input.lexical.sources.map((source) => source.chunkId));
  const shadowIds = input.shadowHybrid?.sources.map((source) => source.chunkId) ?? [];

  return {
    attempted: input.attempted,
    available: input.available,
    semanticStoreAvailable: input.semanticStoreAvailable,
    lexicalTopSourceId,
    shadowHybridTopSourceId,
    topSourceChanged: Boolean(lexicalTopSourceId && shadowHybridTopSourceId && lexicalTopSourceId !== shadowHybridTopSourceId),
    lexicalCandidateCount: input.lexical.metadata.lexicalCandidateCount,
    semanticCandidateCount: input.semanticCandidateCount,
    overlapCount: shadowIds.filter((sourceId) => lexicalIds.has(sourceId)).length,
    durationMs: input.durationMs,
    fallbackCategory: input.fallbackCategory,
    provider: input.provider,
    model: input.model,
    dimension: input.dimension,
    diversityApplied: input.diversityApplied
  };
}
