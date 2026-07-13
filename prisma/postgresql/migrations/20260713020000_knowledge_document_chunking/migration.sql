-- AlterTable
ALTER TABLE "KnowledgeChunk" ALTER COLUMN "sourceId" DROP NOT NULL;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "knowledgeDocumentId" TEXT;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "revisionId" TEXT;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "heading" TEXT;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "contentHash" TEXT NOT NULL DEFAULT '';
ALTER TABLE "KnowledgeChunk" ADD COLUMN "chunkIndex" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "characterCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "startOffset" INTEGER;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "endOffset" INTEGER;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "confidenceScore" INTEGER NOT NULL DEFAULT 70;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "sourceType" "KnowledgeSourceType" NOT NULL DEFAULT 'OTHER';
ALTER TABLE "KnowledgeChunk" ADD COLUMN "embeddingStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE "KnowledgeChunk" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

-- Backfill
UPDATE "KnowledgeChunk"
SET
  "heading" = "title",
  "chunkIndex" = "order",
  "characterCount" = length("content")
WHERE "knowledgeDocumentId" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeChunk_knowledgeDocumentId_contentHash_key" ON "KnowledgeChunk"("knowledgeDocumentId", "contentHash");
CREATE INDEX "KnowledgeChunk_sourceId_idx" ON "KnowledgeChunk"("sourceId");
CREATE INDEX "KnowledgeChunk_knowledgeDocumentId_isActive_idx" ON "KnowledgeChunk"("knowledgeDocumentId", "isActive");

-- AddForeignKey
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_knowledgeDocumentId_fkey" FOREIGN KEY ("knowledgeDocumentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "KnowledgeRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
