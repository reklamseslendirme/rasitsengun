CREATE TABLE "new_KnowledgeChunk" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT,
    "knowledgeDocumentId" TEXT,
    "revisionId" TEXT,
    "title" TEXT,
    "heading" TEXT,
    "content" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL DEFAULT '',
    "order" INTEGER NOT NULL DEFAULT 0,
    "chunkIndex" INTEGER NOT NULL DEFAULT 0,
    "tokenCount" INTEGER,
    "characterCount" INTEGER NOT NULL DEFAULT 0,
    "startOffset" INTEGER,
    "endOffset" INTEGER,
    "confidenceScore" INTEGER NOT NULL DEFAULT 70,
    "sourceType" TEXT NOT NULL DEFAULT 'OTHER',
    "embeddingStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "embeddingMock" JSONB,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeChunk_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "KnowledgeSource" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeChunk_knowledgeDocumentId_fkey" FOREIGN KEY ("knowledgeDocumentId") REFERENCES "KnowledgeDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeChunk_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "KnowledgeRevision" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "new_KnowledgeChunk" (
    "id",
    "sourceId",
    "title",
    "heading",
    "content",
    "contentHash",
    "order",
    "chunkIndex",
    "tokenCount",
    "characterCount",
    "confidenceScore",
    "sourceType",
    "embeddingStatus",
    "isActive",
    "embeddingMock",
    "metadata",
    "createdAt",
    "updatedAt"
)
SELECT
    "id",
    "sourceId",
    "title",
    "title",
    "content",
    '',
    "order",
    "order",
    "tokenCount",
    length("content"),
    70,
    'OTHER',
    'NOT_STARTED',
    true,
    "embeddingMock",
    "metadata",
    "createdAt",
    "updatedAt"
FROM "KnowledgeChunk";

DROP TABLE "KnowledgeChunk";
ALTER TABLE "new_KnowledgeChunk" RENAME TO "KnowledgeChunk";

CREATE UNIQUE INDEX "KnowledgeChunk_knowledgeDocumentId_contentHash_key" ON "KnowledgeChunk"("knowledgeDocumentId", "contentHash");
CREATE INDEX "KnowledgeChunk_sourceId_idx" ON "KnowledgeChunk"("sourceId");
CREATE INDEX "KnowledgeChunk_knowledgeDocumentId_isActive_idx" ON "KnowledgeChunk"("knowledgeDocumentId", "isActive");
