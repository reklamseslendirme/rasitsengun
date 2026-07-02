ALTER TABLE "Lead" ADD COLUMN "leadScore" TEXT;
ALTER TABLE "Lead" ADD COLUMN "qualification" JSONB;
ALTER TABLE "Lead" ADD COLUMN "sourcePath" TEXT;
ALTER TABLE "Lead" ADD COLUMN "citySlug" TEXT;
ALTER TABLE "Lead" ADD COLUMN "serviceSlug" TEXT;
ALTER TABLE "Lead" ADD COLUMN "aiConversationId" TEXT;

ALTER TABLE "AIConversation" ADD COLUMN "leadScore" TEXT DEFAULT 'low';
ALTER TABLE "AIConversation" ADD COLUMN "qualificationScore" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AIConversation" ADD COLUMN "qualification" JSONB;
ALTER TABLE "AIConversation" ADD COLUMN "documentStatus" TEXT;
ALTER TABLE "AIConversation" ADD COLUMN "caseType" TEXT;
ALTER TABLE "AIConversation" ADD COLUMN "nextQuestions" JSONB;
ALTER TABLE "AIConversation" ADD COLUMN "sourcePath" TEXT;

ALTER TABLE "KnowledgeSource" ADD COLUMN "category" TEXT;
ALTER TABLE "KnowledgeSource" ADD COLUMN "indexedAt" DATETIME;
ALTER TABLE "KnowledgeSource" ADD COLUMN "chunkCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "KnowledgeChunk" ADD COLUMN "tokenCount" INTEGER;
ALTER TABLE "KnowledgeChunk" ADD COLUMN "embeddingMock" JSONB;

CREATE TABLE "ConversionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stage" TEXT NOT NULL,
    "sourcePath" TEXT,
    "citySlug" TEXT,
    "serviceSlug" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "visitorId" TEXT,
    "sessionId" TEXT,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "IntegrationEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "channel" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "recipient" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "payload" JSONB NOT NULL,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" DATETIME
);

CREATE TABLE "DocumentAnalysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'mock',
    "documentKind" TEXT,
    "extractedDate" DATETIME,
    "parties" JSONB,
    "possibleCaseType" TEXT,
    "confidence" INTEGER NOT NULL DEFAULT 50,
    "rawText" TEXT,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DocumentAnalysis_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ConversionEvent_stage_createdAt_idx" ON "ConversionEvent"("stage", "createdAt");
CREATE INDEX "ConversionEvent_sourcePath_idx" ON "ConversionEvent"("sourcePath");
CREATE INDEX "ConversionEvent_entityType_entityId_idx" ON "ConversionEvent"("entityType", "entityId");
CREATE INDEX "IntegrationEvent_channel_status_createdAt_idx" ON "IntegrationEvent"("channel", "status", "createdAt");
CREATE INDEX "IntegrationEvent_entityType_entityId_idx" ON "IntegrationEvent"("entityType", "entityId");
CREATE INDEX "DocumentAnalysis_documentId_idx" ON "DocumentAnalysis"("documentId");
CREATE INDEX "DocumentAnalysis_possibleCaseType_idx" ON "DocumentAnalysis"("possibleCaseType");
