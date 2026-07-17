CREATE TABLE "EditorialItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contentFamily" TEXT NOT NULL,
    "workflowStatus" TEXT NOT NULL DEFAULT 'IDEA',
    "currentRevisionNumber" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "publicVisibilityAllowed" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "archivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EditorialItem_contentFamily_check" CHECK ("contentFamily" IN ('PROGRAMMATIC_LANDING', 'SERVICE_AREA', 'ARTICLE', 'FAQ', 'GLOSSARY_TERM', 'PETITION_TEMPLATE', 'DOCUMENT_TEMPLATE', 'COURT_DECISION', 'KNOWLEDGE_DOCUMENT', 'INTERNAL_NOTE')),
    CONSTRAINT "EditorialItem_workflowStatus_check" CHECK ("workflowStatus" IN ('IDEA', 'AI_DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED')),
    CONSTRAINT "EditorialItem_currentRevisionNumber_check" CHECK ("currentRevisionNumber" IS NULL OR "currentRevisionNumber" > 0),
    CONSTRAINT "EditorialItem_version_check" CHECK ("version" >= 1),
    CONSTRAINT "EditorialItem_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "EditorialItem_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "EditorialRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "editorialItemId" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "sourceType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "structuredMetadata" JSONB,
    "contentHash" TEXT NOT NULL,
    "changeSummary" TEXT,
    "contentScore" INTEGER,
    "uniquenessScore" INTEGER,
    "createdByUserId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EditorialRevision_sourceType_check" CHECK ("sourceType" IN ('HUMAN', 'AI', 'IMPORT', 'SYSTEM')),
    CONSTRAINT "EditorialRevision_revisionNumber_check" CHECK ("revisionNumber" > 0),
    CONSTRAINT "EditorialRevision_contentScore_check" CHECK ("contentScore" IS NULL OR "contentScore" BETWEEN 0 AND 100),
    CONSTRAINT "EditorialRevision_uniquenessScore_check" CHECK ("uniquenessScore" IS NULL OR "uniquenessScore" BETWEEN 0 AND 100),
    CONSTRAINT "EditorialRevision_human_creator_check" CHECK ("sourceType" <> 'HUMAN' OR "createdByUserId" IS NOT NULL),
    CONSTRAINT "EditorialRevision_editorialItemId_fkey" FOREIGN KEY ("editorialItemId") REFERENCES "EditorialItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialRevision_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "EditorialApproval" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "editorialItemId" TEXT NOT NULL,
    "editorialRevisionId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reviewedByUserId" TEXT NOT NULL,
    "reason" TEXT,
    "metadata" JSONB,
    "invalidatedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EditorialApproval_decision_check" CHECK ("decision" IN ('APPROVED', 'CHANGES_REQUESTED', 'REJECTED')),
    CONSTRAINT "EditorialApproval_editorialItemId_fkey" FOREIGN KEY ("editorialItemId") REFERENCES "EditorialItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialApproval_editorialItemId_editorialRevisionId_fkey" FOREIGN KEY ("editorialItemId", "editorialRevisionId") REFERENCES "EditorialRevision" ("editorialItemId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialApproval_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "EditorialPublication" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "editorialItemId" TEXT NOT NULL,
    "editorialRevisionId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "scheduledAt" DATETIME,
    "publishedAt" DATETIME,
    "unpublishedAt" DATETIME,
    "archivedAt" DATETIME,
    "performedByUserId" TEXT NOT NULL,
    "reason" TEXT,
    "idempotencyKey" TEXT,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EditorialPublication_action_check" CHECK ("action" IN ('SCHEDULED', 'PUBLISHED', 'UNPUBLISHED', 'RETURNED_TO_REVIEW', 'ARCHIVED')),
    CONSTRAINT "EditorialPublication_action_timestamp_check" CHECK (
        ("action" = 'SCHEDULED' AND "scheduledAt" IS NOT NULL) OR
        ("action" = 'PUBLISHED' AND "publishedAt" IS NOT NULL) OR
        ("action" = 'UNPUBLISHED' AND "unpublishedAt" IS NOT NULL) OR
        ("action" = 'ARCHIVED' AND "archivedAt" IS NOT NULL) OR
        ("action" = 'RETURNED_TO_REVIEW')
    ),
    CONSTRAINT "EditorialPublication_editorialItemId_fkey" FOREIGN KEY ("editorialItemId") REFERENCES "EditorialItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialPublication_editorialItemId_editorialRevisionId_fkey" FOREIGN KEY ("editorialItemId", "editorialRevisionId") REFERENCES "EditorialRevision" ("editorialItemId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialPublication_performedByUserId_fkey" FOREIGN KEY ("performedByUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "EditorialTargetLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "editorialItemId" TEXT NOT NULL,
    "contentFamily" TEXT NOT NULL,
    "cityServiceLandingId" TEXT,
    "serviceAreaId" TEXT,
    "articleId" TEXT,
    "faqId" TEXT,
    "glossaryTermId" TEXT,
    "knowledgeDocumentId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EditorialTargetLink_contentFamily_check" CHECK ("contentFamily" IN ('PROGRAMMATIC_LANDING', 'SERVICE_AREA', 'ARTICLE', 'FAQ', 'GLOSSARY_TERM', 'PETITION_TEMPLATE', 'DOCUMENT_TEMPLATE', 'COURT_DECISION', 'KNOWLEDGE_DOCUMENT', 'INTERNAL_NOTE')),
    CONSTRAINT "EditorialTargetLink_exactly_one_target_check" CHECK (
        (CASE WHEN "cityServiceLandingId" IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN "serviceAreaId" IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN "articleId" IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN "faqId" IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN "glossaryTermId" IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN "knowledgeDocumentId" IS NOT NULL THEN 1 ELSE 0 END) = 1
    ),
    CONSTRAINT "EditorialTargetLink_family_target_check" CHECK (
        ("contentFamily" = 'PROGRAMMATIC_LANDING' AND "cityServiceLandingId" IS NOT NULL) OR
        ("contentFamily" = 'SERVICE_AREA' AND "serviceAreaId" IS NOT NULL) OR
        ("contentFamily" = 'ARTICLE' AND "articleId" IS NOT NULL) OR
        ("contentFamily" = 'FAQ' AND "faqId" IS NOT NULL) OR
        ("contentFamily" = 'GLOSSARY_TERM' AND "glossaryTermId" IS NOT NULL) OR
        ("contentFamily" IN ('PETITION_TEMPLATE', 'DOCUMENT_TEMPLATE', 'COURT_DECISION', 'KNOWLEDGE_DOCUMENT', 'INTERNAL_NOTE') AND "knowledgeDocumentId" IS NOT NULL)
    ),
    CONSTRAINT "EditorialTargetLink_editorialItemId_contentFamily_fkey" FOREIGN KEY ("editorialItemId", "contentFamily") REFERENCES "EditorialItem" ("id", "contentFamily") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EditorialTargetLink_cityServiceLandingId_fkey" FOREIGN KEY ("cityServiceLandingId") REFERENCES "CityServiceLanding" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialTargetLink_serviceAreaId_fkey" FOREIGN KEY ("serviceAreaId") REFERENCES "ServiceArea" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialTargetLink_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialTargetLink_faqId_fkey" FOREIGN KEY ("faqId") REFERENCES "FAQ" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialTargetLink_glossaryTermId_fkey" FOREIGN KEY ("glossaryTermId") REFERENCES "GlossaryTerm" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EditorialTargetLink_knowledgeDocumentId_fkey" FOREIGN KEY ("knowledgeDocumentId") REFERENCES "KnowledgeDocument" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EditorialItem_id_contentFamily_key" ON "EditorialItem"("id", "contentFamily");
CREATE INDEX "EditorialItem_workflowStatus_contentFamily_idx" ON "EditorialItem"("workflowStatus", "contentFamily");
CREATE INDEX "EditorialItem_workflowStatus_updatedAt_idx" ON "EditorialItem"("workflowStatus", "updatedAt");
CREATE INDEX "EditorialItem_contentFamily_workflowStatus_updatedAt_idx" ON "EditorialItem"("contentFamily", "workflowStatus", "updatedAt");

CREATE UNIQUE INDEX "EditorialRevision_editorialItemId_revisionNumber_key" ON "EditorialRevision"("editorialItemId", "revisionNumber");
CREATE UNIQUE INDEX "EditorialRevision_editorialItemId_id_key" ON "EditorialRevision"("editorialItemId", "id");
CREATE INDEX "EditorialRevision_editorialItemId_createdAt_idx" ON "EditorialRevision"("editorialItemId", "createdAt");
CREATE INDEX "EditorialRevision_createdByUserId_idx" ON "EditorialRevision"("createdByUserId");

CREATE INDEX "EditorialApproval_editorialItemId_createdAt_idx" ON "EditorialApproval"("editorialItemId", "createdAt");
CREATE INDEX "EditorialApproval_editorialRevisionId_idx" ON "EditorialApproval"("editorialRevisionId");
CREATE INDEX "EditorialApproval_reviewedByUserId_createdAt_idx" ON "EditorialApproval"("reviewedByUserId", "createdAt");

CREATE UNIQUE INDEX "EditorialPublication_idempotencyKey_key" ON "EditorialPublication"("idempotencyKey");
CREATE INDEX "EditorialPublication_editorialItemId_createdAt_idx" ON "EditorialPublication"("editorialItemId", "createdAt");
CREATE INDEX "EditorialPublication_editorialRevisionId_idx" ON "EditorialPublication"("editorialRevisionId");
CREATE INDEX "EditorialPublication_action_scheduledAt_idx" ON "EditorialPublication"("action", "scheduledAt");
CREATE INDEX "EditorialPublication_performedByUserId_createdAt_idx" ON "EditorialPublication"("performedByUserId", "createdAt");

CREATE UNIQUE INDEX "EditorialTargetLink_editorialItemId_key" ON "EditorialTargetLink"("editorialItemId");
CREATE UNIQUE INDEX "EditorialTargetLink_cityServiceLandingId_key" ON "EditorialTargetLink"("cityServiceLandingId");
CREATE UNIQUE INDEX "EditorialTargetLink_serviceAreaId_key" ON "EditorialTargetLink"("serviceAreaId");
CREATE UNIQUE INDEX "EditorialTargetLink_articleId_key" ON "EditorialTargetLink"("articleId");
CREATE UNIQUE INDEX "EditorialTargetLink_faqId_key" ON "EditorialTargetLink"("faqId");
CREATE UNIQUE INDEX "EditorialTargetLink_glossaryTermId_key" ON "EditorialTargetLink"("glossaryTermId");
CREATE UNIQUE INDEX "EditorialTargetLink_knowledgeDocumentId_key" ON "EditorialTargetLink"("knowledgeDocumentId");
CREATE UNIQUE INDEX "EditorialTargetLink_editorialItemId_contentFamily_key" ON "EditorialTargetLink"("editorialItemId", "contentFamily");
CREATE INDEX "EditorialTargetLink_contentFamily_idx" ON "EditorialTargetLink"("contentFamily");
