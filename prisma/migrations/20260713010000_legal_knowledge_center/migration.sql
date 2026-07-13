CREATE TABLE "KnowledgeCategory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "parentId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "KnowledgeCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "KnowledgeDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "categoryId" TEXT,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'OTHER',
    "sourceName" TEXT,
    "sourceUrl" TEXT,
    "sourceDate" DATETIME,
    "authority" TEXT,
    "language" TEXT NOT NULL DEFAULT 'tr',
    "version" TEXT NOT NULL DEFAULT 'v1',
    "confidenceScore" INTEGER NOT NULL DEFAULT 70,
    "aiUsable" BOOLEAN NOT NULL DEFAULT false,
    "seoUsable" BOOLEAN NOT NULL DEFAULT false,
    "assistantUsable" BOOLEAN NOT NULL DEFAULT false,
    "ragUsable" BOOLEAN NOT NULL DEFAULT false,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "embeddingStatus" TEXT NOT NULL DEFAULT 'pending',
    "indexStatus" TEXT NOT NULL DEFAULT 'pending',
    "tokenCount" INTEGER NOT NULL DEFAULT 0,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "lastIndexedAt" DATETIME,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeDocument_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "KnowledgeCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeDocument_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "KnowledgeRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceName" TEXT,
    "sourceUrl" TEXT,
    "sourceDate" DATETIME,
    "authority" TEXT,
    "language" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "confidenceScore" INTEGER NOT NULL,
    "aiUsable" BOOLEAN NOT NULL,
    "seoUsable" BOOLEAN NOT NULL,
    "assistantUsable" BOOLEAN NOT NULL,
    "ragUsable" BOOLEAN NOT NULL,
    "isPublished" BOOLEAN NOT NULL,
    "changedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeRevision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeRevision_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "KnowledgeTag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "KnowledgeDocumentTag" (
    "documentId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeDocumentTag_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KnowledgeDocumentTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "KnowledgeTag" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY ("documentId", "tagId")
);

CREATE UNIQUE INDEX "KnowledgeCategory_slug_key" ON "KnowledgeCategory"("slug");
CREATE INDEX "KnowledgeCategory_parentId_idx" ON "KnowledgeCategory"("parentId");
CREATE INDEX "KnowledgeCategory_isPublished_deletedAt_idx" ON "KnowledgeCategory"("isPublished", "deletedAt");

CREATE UNIQUE INDEX "KnowledgeDocument_slug_key" ON "KnowledgeDocument"("slug");
CREATE INDEX "KnowledgeDocument_categoryId_idx" ON "KnowledgeDocument"("categoryId");
CREATE INDEX "KnowledgeDocument_sourceType_isPublished_idx" ON "KnowledgeDocument"("sourceType", "isPublished");
CREATE INDEX "KnowledgeDocument_aiUsable_ragUsable_idx" ON "KnowledgeDocument"("aiUsable", "ragUsable");
CREATE INDEX "KnowledgeDocument_deletedAt_idx" ON "KnowledgeDocument"("deletedAt");

CREATE INDEX "KnowledgeRevision_documentId_createdAt_idx" ON "KnowledgeRevision"("documentId", "createdAt");

CREATE UNIQUE INDEX "KnowledgeTag_slug_key" ON "KnowledgeTag"("slug");
CREATE INDEX "KnowledgeTag_isPublished_deletedAt_idx" ON "KnowledgeTag"("isPublished", "deletedAt");
CREATE INDEX "KnowledgeDocumentTag_tagId_idx" ON "KnowledgeDocumentTag"("tagId");
