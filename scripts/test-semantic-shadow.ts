import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { semanticScoresForHybridFixture } from "../tests/fixtures/rag-hybrid-semantic-adapter";
import { ragQualityCandidates } from "../tests/fixtures/rag-quality-corpus";
import { ragQualityQueryCases } from "../tests/fixtures/rag-quality-queries";
import type { SemanticSearchResponse, SemanticStore, SemanticStoreReadiness } from "../lib/ai/semantic-store";

type ModuleLoader = {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => {
  if (request === "server-only") return {};
  return originalLoad(request, parent, isMain);
};

async function main() {
  const shadowModule = await import("../lib/ai/semantic-shadow");
  const modeModule = await import("../lib/ai/retrieval-mode");
  const retrievalModule = await import("../lib/ai/retrieval");
  const { retrieveLegalKnowledgeWithSemanticShadow } = shadowModule;
  const { getRetrievalFeatureMode } = modeModule;
  const { retrieveLegalKnowledgeFromCandidates } = retrievalModule;

  const testCase = ragQualityQueryCases.find((item) => item.id === "rq_004_sure_keyword");
  assert.ok(testCase);
  const lexical = retrieveLegalKnowledgeFromCandidates({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    config: { maxResults: 5, maxChunksPerDocument: 2, minScore: 5, maxContextCharacters: 4500, candidateLimit: 180 }
  });
  assert.equal(lexical.sources[0]?.chunkId, "src_tebligat_kontrol");

  let storeCalls = 0;
  const store = mockSemanticStore(() => {
    storeCalls += 1;
    return semanticResponseForCase(testCase);
  });

  const lexicalMode = await retrieveLegalKnowledgeWithSemanticShadow({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    mode: "lexical",
    queryVector: [1, 0],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    config: { maxResults: 5, maxChunksPerDocument: 2, minScore: 5, maxContextCharacters: 4500, candidateLimit: 180 }
  }, { semanticStore: store });
  assert.deepEqual(lexicalMode.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));
  assert.equal(storeCalls, 0);

  const presentation = await retrieveLegalKnowledgeWithSemanticShadow({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    presentationMode: true,
    mode: "hybrid_shadow",
    queryVector: [1, 0],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    config: { maxResults: 5, maxChunksPerDocument: 2, minScore: 5, maxContextCharacters: 4500, candidateLimit: 180 }
  }, { semanticStore: store });
  assert.deepEqual(presentation.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));
  assert.equal(presentation.metadata.retrievalMode, "lexical");
  assert.equal(storeCalls, 0);

  const shadow = await retrieveLegalKnowledgeWithSemanticShadow({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    mode: "hybrid_shadow",
    queryVector: [1, 0],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    config: { maxResults: 5, maxChunksPerDocument: 2, minScore: 5, maxContextCharacters: 4500, candidateLimit: 180 }
  }, { semanticStore: store });
  assert.deepEqual(shadow.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));
  assert.equal(shadow.metadata.retrievalMode, "hybrid_shadow");
  assert.equal(shadow.metadata.embeddingProviderUsed, false);
  assert.equal(shadow.metadata.shadow?.available, true);
  assert.equal(shadow.metadata.shadow?.lexicalTopSourceId, "src_tebligat_kontrol");
  assert.equal(shadow.metadata.shadow?.shadowHybridTopSourceId, "src_sure_genel");
  assert.equal(shadow.metadata.shadow?.topSourceChanged, true);
  assert.ok(storeCalls > 0);

  const active = await retrieveLegalKnowledgeWithSemanticShadow({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    mode: "hybrid_active",
    queryVector: [1, 0],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    config: { maxResults: 5, maxChunksPerDocument: 2, minScore: 5, maxContextCharacters: 4500, candidateLimit: 180 }
  }, { semanticStore: store });
  assert.equal(active.metadata.retrievalMode, "hybrid_active");
  assert.equal(active.sources[0]?.chunkId, "src_sure_genel");

  const unavailable = await retrieveLegalKnowledgeWithSemanticShadow({
    category: testCase.category,
    message: testCase.query,
    candidates: ragQualityCandidates,
    mode: "hybrid_shadow",
    queryVector: [1, 0],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    config: { maxResults: 5, maxChunksPerDocument: 2, minScore: 5, maxContextCharacters: 4500, candidateLimit: 180 }
  }, { semanticStore: mockSemanticStore(() => ({ status: "unavailable", reason: "store_down", results: [], durationMs: 1 }), { available: false, reason: "store_unavailable" }) });
  assert.deepEqual(unavailable.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));
  assert.equal(unavailable.metadata.shadow?.fallbackCategory, "store_unavailable");

  assert.equal(getRetrievalFeatureMode({ env: {} }), "lexical");
  assert.equal(getRetrievalFeatureMode({ env: { SEMANTIC_RETRIEVAL_ENABLED: "true", RETRIEVAL_MODE: "hybrid_shadow" } }), "hybrid_shadow");
  assert.equal(getRetrievalFeatureMode({ env: { SEMANTIC_RETRIEVAL_ENABLED: "true", RETRIEVAL_MODE: "hybrid_active" } }), "hybrid_active");
  assert.equal(getRetrievalFeatureMode({ env: { SEMANTIC_RETRIEVAL_ENABLED: "true", RETRIEVAL_MODE: "hybrid_active" }, presentationMode: true }), "lexical");

  console.log("Semantic shadow tests passed.");
}

function semanticResponseForCase(testCase: typeof ragQualityQueryCases[number]): SemanticSearchResponse {
  const scores = semanticScoresForHybridFixture(testCase, ragQualityCandidates);
  return {
    status: "available",
    durationMs: 3,
    results: Array.from(scores.entries()).map(([chunkId, similarity]) => {
      const candidate = ragQualityCandidates.find((item) => item.chunkId === chunkId);
      assert.ok(candidate);
      return {
        chunkId,
        documentId: candidate.documentId,
        similarity,
        distance: 1 - similarity,
        provider: "openai",
        model: "text-embedding-3-small",
        dimension: 2,
        contentHash: `hash_${chunkId}`
      };
    })
  };
}

function mockSemanticStore(
  search: () => SemanticSearchResponse,
  readiness: SemanticStoreReadiness = { available: true }
): SemanticStore {
  return {
    readiness: () => readiness,
    upsertEmbedding: async () => undefined,
    getEmbeddingState: async () => null,
    getLatestEmbeddingState: async () => null,
    searchByVector: async () => search()
  };
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
