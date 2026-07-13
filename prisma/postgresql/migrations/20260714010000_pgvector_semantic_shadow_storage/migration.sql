-- Enable pgvector for future semantic retrieval storage.
CREATE EXTENSION IF NOT EXISTS vector;

-- Separate embedding table keeps model/dimension/version changes isolated from KnowledgeChunk.
CREATE TABLE IF NOT EXISTS "KnowledgeChunkEmbedding" (
    "id" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dimension" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "chunkContentHash" TEXT NOT NULL,
    "embeddingFormatVersion" TEXT NOT NULL DEFAULT 'semantic-v1',
    "embedding" vector NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "errorCategory" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeChunkEmbedding_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "KnowledgeChunkEmbedding_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "KnowledgeChunk"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeChunkEmbedding_dimension_check" CHECK ("dimension" > 0),
    CONSTRAINT "KnowledgeChunkEmbedding_status_check" CHECK ("status" IN ('PENDING', 'READY', 'STALE', 'FAILED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeChunkEmbedding_chunkId_provider_model_contentHash_key"
    ON "KnowledgeChunkEmbedding"("chunkId", "provider", "model", "contentHash");

CREATE INDEX IF NOT EXISTS "KnowledgeChunkEmbedding_chunkId_idx"
    ON "KnowledgeChunkEmbedding"("chunkId");

CREATE INDEX IF NOT EXISTS "KnowledgeChunkEmbedding_provider_model_dimension_status_idx"
    ON "KnowledgeChunkEmbedding"("provider", "model", "dimension", "status");

CREATE INDEX IF NOT EXISTS "KnowledgeChunkEmbedding_chunkContentHash_idx"
    ON "KnowledgeChunkEmbedding"("chunkContentHash");
