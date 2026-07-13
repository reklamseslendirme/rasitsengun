-- CreateEnum
CREATE TYPE "KnowledgeSourceType" AS ENUM ('LAW', 'REGULATION', 'SUPREME_COURT', 'COUNCIL_OF_STATE', 'CONSTITUTIONAL_COURT', 'ECHR', 'ARTICLE', 'SERVICE', 'FAQ', 'CALCULATOR', 'PETITION', 'TEMPLATE', 'NOTE', 'OTHER');

-- CreateTable
CREATE TABLE "KnowledgeCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "parentId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeDocument" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "sourceType" "KnowledgeSourceType" NOT NULL DEFAULT 'OTHER',
    "sourceName" TEXT,
    "sourceUrl" TEXT,
    "sourceDate" TIMESTAMP(3),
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
    "lastIndexedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeRevision" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "sourceType" "KnowledgeSourceType" NOT NULL,
    "sourceName" TEXT,
    "sourceUrl" TEXT,
    "sourceDate" TIMESTAMP(3),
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
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeTag" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeDocumentTag" (
    "documentId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeDocumentTag_pkey" PRIMARY KEY ("documentId","tagId")
);

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeCategory_slug_key" ON "KnowledgeCategory"("slug");
CREATE INDEX "KnowledgeCategory_parentId_idx" ON "KnowledgeCategory"("parentId");
CREATE INDEX "KnowledgeCategory_isPublished_deletedAt_idx" ON "KnowledgeCategory"("isPublished", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeDocument_slug_key" ON "KnowledgeDocument"("slug");
CREATE INDEX "KnowledgeDocument_categoryId_idx" ON "KnowledgeDocument"("categoryId");
CREATE INDEX "KnowledgeDocument_sourceType_isPublished_idx" ON "KnowledgeDocument"("sourceType", "isPublished");
CREATE INDEX "KnowledgeDocument_aiUsable_ragUsable_idx" ON "KnowledgeDocument"("aiUsable", "ragUsable");
CREATE INDEX "KnowledgeDocument_deletedAt_idx" ON "KnowledgeDocument"("deletedAt");

-- CreateIndex
CREATE INDEX "KnowledgeRevision_documentId_createdAt_idx" ON "KnowledgeRevision"("documentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeTag_slug_key" ON "KnowledgeTag"("slug");
CREATE INDEX "KnowledgeTag_isPublished_deletedAt_idx" ON "KnowledgeTag"("isPublished", "deletedAt");
CREATE INDEX "KnowledgeDocumentTag_tagId_idx" ON "KnowledgeDocumentTag"("tagId");

-- AddForeignKey
ALTER TABLE "KnowledgeCategory" ADD CONSTRAINT "KnowledgeCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "KnowledgeCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "KnowledgeCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "KnowledgeRevision" ADD CONSTRAINT "KnowledgeRevision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KnowledgeRevision" ADD CONSTRAINT "KnowledgeRevision_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "KnowledgeDocumentTag" ADD CONSTRAINT "KnowledgeDocumentTag_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KnowledgeDocumentTag" ADD CONSTRAINT "KnowledgeDocumentTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "KnowledgeTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
