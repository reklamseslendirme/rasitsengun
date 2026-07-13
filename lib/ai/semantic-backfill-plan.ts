import {
  SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
  semanticContentHash,
  semanticEmbeddingIdempotencyKey
} from "@/lib/ai/semantic-content-hash";

export type SemanticBackfillCandidate = {
  documentId: string;
  chunkId: string;
  contentHash?: string | null;
  title: string;
  heading: string | null;
  content: string;
  isActive: boolean;
  isPublished: boolean;
  aiUsable: boolean;
  assistantUsable: boolean;
  ragUsable: boolean;
  indexStatus: string;
  deletedAt: string | null;
};

export type ExistingSemanticEmbeddingSummary = {
  chunkId: string;
  provider: string;
  model: string;
  dimension: number;
  contentHash: string;
  chunkContentHash: string;
  status: "PENDING" | "READY" | "STALE" | "FAILED";
};

export type SemanticBackfillPlanItem = {
  chunkId: string;
  documentId: string;
  status: "missing" | "stale" | "ready" | "skipped";
  reason: string;
  contentHash: string;
  chunkContentHash: string;
  idempotencyKey: string;
  characterCount: number;
  estimatedTokenCount: number;
};

export type SemanticBackfillPlan = {
  dryRun: true;
  provider: string;
  model: string;
  dimension: number;
  embeddingFormatVersion: string;
  selectedBatchSize: number;
  estimatedBatchCount: number;
  totalEligibleChunks: number;
  missingChunks: number;
  staleChunks: number;
  readyChunks: number;
  skippedChunks: number;
  estimatedCharacters: number;
  estimatedTokens: number;
  resumeCursor: string | null;
  idempotencyKeyFields: string[];
  costEstimate: "not_calculated";
  writesPlanned: false;
  providerCallsPlanned: false;
  items: SemanticBackfillPlanItem[];
};

type SemanticBackfillConfig = {
  provider: string;
  model: string;
  dimension: number;
  batchSize: number;
};

const DEFAULT_SEMANTIC_BACKFILL_CONFIG: SemanticBackfillConfig = {
  provider: "none",
  model: "text-embedding-3-small",
  dimension: 1536,
  batchSize: 32
};

export function planSemanticBackfill(input: {
  candidates: SemanticBackfillCandidate[];
  existingEmbeddings?: ExistingSemanticEmbeddingSummary[];
  config?: Partial<SemanticBackfillConfig>;
}): SemanticBackfillPlan {
  const defaults = DEFAULT_SEMANTIC_BACKFILL_CONFIG;
  const provider = input.config?.provider ?? defaults.provider;
  const model = input.config?.model ?? defaults.model;
  const dimension = input.config?.dimension ?? defaults.dimension;
  const selectedBatchSize = input.config?.batchSize ?? defaults.batchSize;
  const existingByIdempotencyKey = new Map(
    (input.existingEmbeddings ?? []).map((item) => [
      semanticEmbeddingIdempotencyKey({
        chunkId: item.chunkId,
        provider: item.provider,
        model: item.model,
        contentHash: item.contentHash
      }),
      item
    ])
  );
  const existingByChunk = new Map((input.existingEmbeddings ?? []).map((item) => [`${item.chunkId}:${item.provider}:${item.model}`, item]));

  const items = input.candidates.map((candidate): SemanticBackfillPlanItem => {
    const contentHash = semanticContentHash({
      title: candidate.title,
      heading: candidate.heading,
      content: candidate.content,
      formatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION
    });
    const chunkContentHash = candidate.contentHash ?? contentHash;
    const idempotencyKey = semanticEmbeddingIdempotencyKey({ chunkId: candidate.chunkId, provider, model, contentHash });
    const characterCount = candidate.content.length;
    const estimatedTokenCount = estimateSemanticTokenCount(candidate.content);

    if (!isEligibleBackfillCandidate(candidate)) {
      return {
        chunkId: candidate.chunkId,
        documentId: candidate.documentId,
        status: "skipped",
        reason: "not_eligible",
        contentHash,
        chunkContentHash,
        idempotencyKey,
        characterCount,
        estimatedTokenCount
      };
    }

    const exact = existingByIdempotencyKey.get(idempotencyKey);
    if (exact?.status === "READY" && exact.dimension === dimension && exact.chunkContentHash === chunkContentHash) {
      return {
        chunkId: candidate.chunkId,
        documentId: candidate.documentId,
        status: "ready",
        reason: "current_embedding_ready",
        contentHash,
        chunkContentHash,
        idempotencyKey,
        characterCount,
        estimatedTokenCount
      };
    }

    const previous = existingByChunk.get(`${candidate.chunkId}:${provider}:${model}`);
    if (previous) {
      return {
        chunkId: candidate.chunkId,
        documentId: candidate.documentId,
        status: "stale",
        reason: staleReason(previous, { contentHash, chunkContentHash, dimension }),
        contentHash,
        chunkContentHash,
        idempotencyKey,
        characterCount,
        estimatedTokenCount
      };
    }

    return {
      chunkId: candidate.chunkId,
      documentId: candidate.documentId,
      status: "missing",
      reason: "embedding_missing",
      contentHash,
      chunkContentHash,
      idempotencyKey,
      characterCount,
      estimatedTokenCount
    };
  });

  const actionable = items.filter((item) => item.status === "missing" || item.status === "stale");

  return {
    dryRun: true,
    provider,
    model,
    dimension,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    selectedBatchSize,
    estimatedBatchCount: actionable.length ? Math.ceil(actionable.length / selectedBatchSize) : 0,
    totalEligibleChunks: items.filter((item) => item.status !== "skipped").length,
    missingChunks: items.filter((item) => item.status === "missing").length,
    staleChunks: items.filter((item) => item.status === "stale").length,
    readyChunks: items.filter((item) => item.status === "ready").length,
    skippedChunks: items.filter((item) => item.status === "skipped").length,
    estimatedCharacters: actionable.reduce((sum, item) => sum + item.characterCount, 0),
    estimatedTokens: actionable.reduce((sum, item) => sum + item.estimatedTokenCount, 0),
    resumeCursor: actionable[0]?.chunkId ?? null,
    idempotencyKeyFields: ["chunkId", "provider", "model", "contentHash"],
    costEstimate: "not_calculated",
    writesPlanned: false,
    providerCallsPlanned: false,
    items
  };
}

function staleReason(
  previous: ExistingSemanticEmbeddingSummary,
  next: { contentHash: string; chunkContentHash: string; dimension: number }
) {
  if (previous.status !== "READY") return `previous_status_${previous.status.toLowerCase()}`;
  if (previous.dimension !== next.dimension) return "dimension_changed";
  if (previous.contentHash !== next.contentHash) return "content_hash_changed";
  if (previous.chunkContentHash !== next.chunkContentHash) return "chunk_content_hash_changed";
  return "embedding_not_current";
}

function estimateSemanticTokenCount(content: string) {
  const trimmed = content.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const characters = trimmed.replace(/\s+/g, "").length;
  return Math.max(1, Math.ceil(Math.max(words * 1.25, characters / 5.5)));
}

function isEligibleBackfillCandidate(candidate: SemanticBackfillCandidate) {
  return candidate.isActive &&
    !candidate.deletedAt &&
    candidate.isPublished &&
    candidate.aiUsable &&
    candidate.assistantUsable &&
    candidate.ragUsable &&
    candidate.indexStatus === "INDEXED";
}
