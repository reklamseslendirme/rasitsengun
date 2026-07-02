CREATE TABLE "ContentDraft" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "cityId" TEXT,
    "serviceAreaId" TEXT,
    "prompt" TEXT NOT NULL,
    "generatedTitle" TEXT,
    "generatedMetaDescription" TEXT,
    "generatedSummary" TEXT,
    "generatedContent" TEXT,
    "generatedFaq" JSONB,
    "generatedSchemaPreview" JSONB,
    "generatedInternalLinks" JSONB,
    "seoRiskNotes" JSONB,
    "legalRiskNotes" JSONB,
    "status" TEXT NOT NULL DEFAULT 'ai_draft',
    "reviewedById" TEXT,
    "approvedById" TEXT,
    "publishedAt" DATETIME,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContentDraft_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ContentDraft_serviceAreaId_fkey" FOREIGN KEY ("serviceAreaId") REFERENCES "ServiceArea" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ContentDraft_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ContentDraft_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ContentDraft_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "ContentDraft_targetType_status_idx" ON "ContentDraft"("targetType", "status");
CREATE INDEX "ContentDraft_cityId_serviceAreaId_idx" ON "ContentDraft"("cityId", "serviceAreaId");
CREATE INDEX "ContentDraft_createdAt_idx" ON "ContentDraft"("createdAt");
