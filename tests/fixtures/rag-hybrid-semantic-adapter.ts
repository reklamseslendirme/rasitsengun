import type { LegalKnowledgeRetrievalCandidate } from "@/lib/ai/retrieval";
import type { RagQualityQueryCase } from "@/tests/fixtures/rag-quality-queries";

/**
 * Test-only semantic signal for the synthetic RAG quality corpus.
 * It does not represent production embedding quality and must not be used as a runtime provider.
 */
export function semanticScoresForHybridFixture(
  testCase: RagQualityQueryCase,
  candidates: LegalKnowledgeRetrievalCandidate[]
) {
  const scores = new Map<string, number>();
  if (!testCase.shouldFindSources) return scores;

  for (const candidate of candidates) {
    if (candidate.chunkId === testCase.expectedTopSourceId) {
      scores.set(candidate.chunkId, 0.99);
      continue;
    }

    if (testCase.expectedSourceIds.includes(candidate.chunkId)) {
      scores.set(candidate.chunkId, 0.93);
      continue;
    }

    if (testCase.expectedDocumentIds.includes(candidate.documentId)) {
      scores.set(candidate.chunkId, 0.82);
      continue;
    }

    const relatedCategory = normalize(candidate.category ?? "").includes(normalize(testCase.category));
    const relatedTag = candidate.tags.some((tag) => normalize(testCase.category).includes(normalize(tag)));
    if (relatedCategory || relatedTag) {
      scores.set(candidate.chunkId, 0.48);
    }
  }

  return scores;
}

function normalize(value: string) {
  return value
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9çğıöşü\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}
