import { Prisma, type PrismaClient } from "@prisma/client";
import { validateVector } from "@/lib/ai/vector-utils";

export const SEMANTIC_EMBEDDING_STATUS = {
  PENDING: "PENDING",
  READY: "READY",
  STALE: "STALE",
  FAILED: "FAILED"
} as const;

export type SemanticEmbeddingStatus = typeof SEMANTIC_EMBEDDING_STATUS[keyof typeof SEMANTIC_EMBEDDING_STATUS];

export type SemanticStoreReadiness =
  | { available: true }
  | { available: false; reason: "not_configured" | "not_postgres" | "pgvector_unavailable" | "store_unavailable" };

export type SemanticStoreUnavailableReason = Extract<SemanticStoreReadiness, { available: false }>["reason"];

export type SemanticEmbeddingUpsertInput = {
  id: string;
  chunkId: string;
  provider: string;
  model: string;
  dimension: number;
  contentHash: string;
  chunkContentHash: string;
  embeddingFormatVersion: string;
  embedding: number[];
  status?: SemanticEmbeddingStatus;
  metadata?: Record<string, unknown> | null;
};

export type SemanticEmbeddingStateInput = {
  chunkId: string;
  provider: string;
  model: string;
  contentHash: string;
  chunkContentHash?: string;
};

export type SemanticEmbeddingState = {
  chunkId: string;
  provider: string;
  model: string;
  dimension: number;
  contentHash: string;
  chunkContentHash: string;
  embeddingFormatVersion: string;
  status: SemanticEmbeddingStatus;
  isCurrent: boolean;
  updatedAt: string;
};

export type SemanticSearchInput = {
  queryVector: number[];
  provider: string;
  model: string;
  dimension: number;
  limit: number;
  minSimilarity?: number;
};

export type SemanticSearchResult = {
  chunkId: string;
  documentId: string;
  similarity: number;
  distance: number;
  provider: string;
  model: string;
  dimension: number;
  contentHash: string;
};

export type SemanticSearchResponse =
  | { status: "available"; results: SemanticSearchResult[]; durationMs: number }
  | { status: "unavailable"; reason: string; results: []; durationMs: number };

export interface SemanticStore {
  readiness(): Promise<SemanticStoreReadiness> | SemanticStoreReadiness;
  upsertEmbedding(input: SemanticEmbeddingUpsertInput): Promise<void>;
  getEmbeddingState(input: SemanticEmbeddingStateInput): Promise<SemanticEmbeddingState | null>;
  getLatestEmbeddingState(input: Omit<SemanticEmbeddingStateInput, "contentHash" | "chunkContentHash">): Promise<SemanticEmbeddingState | null>;
  searchByVector(input: SemanticSearchInput): Promise<SemanticSearchResponse>;
}

export type SemanticStorePrismaClient = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;

type SemanticSearchRow = {
  chunkId: string;
  documentId: string;
  similarity: unknown;
  distance: unknown;
  provider: string;
  model: string;
  dimension: number;
  contentHash: string;
};

type SemanticStateRow = {
  chunkId: string;
  provider: string;
  model: string;
  dimension: number;
  contentHash: string;
  chunkContentHash: string;
  embeddingFormatVersion: string;
  status: SemanticEmbeddingStatus;
  updatedAt: Date | string;
};

export class UnavailableSemanticStore implements SemanticStore {
  constructor(private readonly reason: SemanticStoreUnavailableReason = "not_configured") {}

  readiness(): SemanticStoreReadiness {
    return { available: false, reason: this.reason };
  }

  async upsertEmbedding(): Promise<void> {
    throw new Error("Semantic store is unavailable.");
  }

  async getEmbeddingState(_input: SemanticEmbeddingStateInput): Promise<SemanticEmbeddingState | null> {
    void _input;
    return null;
  }

  async getLatestEmbeddingState(
    _input: Omit<SemanticEmbeddingStateInput, "contentHash" | "chunkContentHash">
  ): Promise<SemanticEmbeddingState | null> {
    void _input;
    return null;
  }

  async searchByVector(_input: SemanticSearchInput): Promise<SemanticSearchResponse> {
    void _input;
    return {
      status: "unavailable",
      reason: this.reason,
      results: [],
      durationMs: 0
    };
  }
}

export class PostgresSemanticStore implements SemanticStore {
  constructor(private readonly client: SemanticStorePrismaClient) {}

  readiness(): SemanticStoreReadiness {
    return { available: true };
  }

  async upsertEmbedding(input: SemanticEmbeddingUpsertInput): Promise<void> {
    const validation = validateVector(input.embedding, input.dimension);
    if (!validation.ok) {
      throw new Error(`Invalid embedding vector: ${validation.error}`);
    }

    const vectorLiteral = vectorToPgLiteral(validation.vector);
    const status = input.status ?? SEMANTIC_EMBEDDING_STATUS.READY;
    const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

    await this.client.$executeRaw(Prisma.sql`
      INSERT INTO "KnowledgeChunkEmbedding" (
        "id",
        "chunkId",
        "provider",
        "model",
        "dimension",
        "contentHash",
        "chunkContentHash",
        "embeddingFormatVersion",
        "embedding",
        "status",
        "errorCategory",
        "lastErrorAt",
        "metadata",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${input.id},
        ${input.chunkId},
        ${input.provider},
        ${input.model},
        ${input.dimension},
        ${input.contentHash},
        ${input.chunkContentHash},
        ${input.embeddingFormatVersion},
        ${vectorLiteral}::vector,
        ${status},
        NULL,
        NULL,
        ${metadataJson}::jsonb,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("chunkId", "provider", "model", "contentHash")
      DO UPDATE SET
        "dimension" = EXCLUDED."dimension",
        "chunkContentHash" = EXCLUDED."chunkContentHash",
        "embeddingFormatVersion" = EXCLUDED."embeddingFormatVersion",
        "embedding" = EXCLUDED."embedding",
        "status" = EXCLUDED."status",
        "errorCategory" = NULL,
        "lastErrorAt" = NULL,
        "metadata" = EXCLUDED."metadata",
        "updatedAt" = CURRENT_TIMESTAMP
    `);
  }

  async getEmbeddingState(input: SemanticEmbeddingStateInput): Promise<SemanticEmbeddingState | null> {
    const rows = await this.client.$queryRaw<SemanticStateRow[]>(Prisma.sql`
      SELECT
        e."chunkId",
        e."provider",
        e."model",
        e."dimension",
        e."contentHash",
        e."chunkContentHash",
        e."embeddingFormatVersion",
        e."status",
        e."updatedAt"
      FROM "KnowledgeChunkEmbedding" e
      WHERE e."chunkId" = ${input.chunkId}
        AND e."provider" = ${input.provider}
        AND e."model" = ${input.model}
        AND e."contentHash" = ${input.contentHash}
      LIMIT 1
    `);
    return stateFromRow(rows[0], input.chunkContentHash);
  }

  async getLatestEmbeddingState(
    input: Omit<SemanticEmbeddingStateInput, "contentHash" | "chunkContentHash">
  ): Promise<SemanticEmbeddingState | null> {
    const rows = await this.client.$queryRaw<SemanticStateRow[]>(Prisma.sql`
      SELECT
        e."chunkId",
        e."provider",
        e."model",
        e."dimension",
        e."contentHash",
        e."chunkContentHash",
        e."embeddingFormatVersion",
        e."status",
        e."updatedAt"
      FROM "KnowledgeChunkEmbedding" e
      WHERE e."chunkId" = ${input.chunkId}
        AND e."provider" = ${input.provider}
        AND e."model" = ${input.model}
      ORDER BY e."updatedAt" DESC, e."contentHash" DESC
      LIMIT 1
    `);
    return stateFromRow(rows[0]);
  }

  async searchByVector(input: SemanticSearchInput): Promise<SemanticSearchResponse> {
    const startedAt = Date.now();
    const validation = validateVector(input.queryVector, input.dimension);
    if (!validation.ok) {
      return {
        status: "unavailable",
        reason: validation.error,
        results: [],
        durationMs: Date.now() - startedAt
      };
    }

    const vectorLiteral = vectorToPgLiteral(validation.vector);
    const limit = Math.min(Math.max(Math.round(input.limit), 1), 50);
    const minSimilarity = typeof input.minSimilarity === "number" ? input.minSimilarity : -1;

    const rows = await this.client.$queryRaw<SemanticSearchRow[]>(Prisma.sql`
      SELECT
        e."chunkId" AS "chunkId",
        c."knowledgeDocumentId" AS "documentId",
        1 - (e."embedding" <=> ${vectorLiteral}::vector) AS "similarity",
        e."embedding" <=> ${vectorLiteral}::vector AS "distance",
        e."provider",
        e."model",
        e."dimension",
        e."contentHash"
      FROM "KnowledgeChunkEmbedding" e
      INNER JOIN "KnowledgeChunk" c ON c."id" = e."chunkId"
      INNER JOIN "KnowledgeDocument" d ON d."id" = c."knowledgeDocumentId"
      WHERE c."isActive" = true
        AND c."knowledgeDocumentId" IS NOT NULL
        AND d."deletedAt" IS NULL
        AND d."isPublished" = true
        AND d."aiUsable" = true
        AND d."assistantUsable" = true
        AND d."ragUsable" = true
        AND d."indexStatus" = 'INDEXED'
        AND e."provider" = ${input.provider}
        AND e."model" = ${input.model}
        AND e."dimension" = ${input.dimension}
        AND e."status" = ${SEMANTIC_EMBEDDING_STATUS.READY}
        AND e."chunkContentHash" = c."contentHash"
        AND 1 - (e."embedding" <=> ${vectorLiteral}::vector) >= ${minSimilarity}
      ORDER BY e."embedding" <=> ${vectorLiteral}::vector ASC
      LIMIT ${limit}
    `);

    return {
      status: "available",
      durationMs: Date.now() - startedAt,
      results: rows
        .filter((row) => row.documentId)
        .map((row) => ({
          chunkId: row.chunkId,
          documentId: row.documentId,
          similarity: clampScore(Number(row.similarity)),
          distance: Number(row.distance),
          provider: row.provider,
          model: row.model,
          dimension: row.dimension,
          contentHash: row.contentHash
        }))
    };
  }
}

function stateFromRow(row: SemanticStateRow | undefined, currentChunkContentHash?: string) {
  if (!row) return null;
  return {
    chunkId: row.chunkId,
    provider: row.provider,
    model: row.model,
    dimension: row.dimension,
    contentHash: row.contentHash,
    chunkContentHash: row.chunkContentHash,
    embeddingFormatVersion: row.embeddingFormatVersion,
    status: row.status,
    isCurrent: currentChunkContentHash ? currentChunkContentHash === row.chunkContentHash : true,
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : row.updatedAt.toISOString()
  } satisfies SemanticEmbeddingState;
}

export function semanticScoresFromResults(results: SemanticSearchResult[]) {
  return new Map(results.map((result) => [result.chunkId, clampScore(result.similarity)]));
}

export function vectorToPgLiteral(vector: number[]) {
  const validation = validateVector(vector);
  if (!validation.ok) {
    throw new Error(`Invalid vector literal: ${validation.error}`);
  }

  return `[${validation.vector.map((value) => Number(value.toFixed(8))).join(",")}]`;
}

function clampScore(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}
