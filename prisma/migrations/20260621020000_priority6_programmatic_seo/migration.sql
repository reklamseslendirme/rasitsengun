CREATE TABLE "City" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "region" TEXT,
    "plateCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "seoTitleTemplate" TEXT,
    "seoDescriptionTemplate" TEXT,
    "introTemplate" TEXT,
    "localContext" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "ServiceSeoProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceAreaId" TEXT NOT NULL,
    "searchIntent" TEXT NOT NULL,
    "primaryKeyword" TEXT NOT NULL,
    "secondaryKeywords" JSONB NOT NULL,
    "contentDepth" INTEGER NOT NULL DEFAULT 70,
    "canonicalMode" TEXT NOT NULL DEFAULT 'SELF',
    "indexMode" TEXT NOT NULL DEFAULT 'INDEX',
    "aiSummary" TEXT,
    "requiredSections" JSONB NOT NULL,
    "schemaTypes" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceSeoProfile_serviceAreaId_fkey" FOREIGN KEY ("serviceAreaId") REFERENCES "ServiceArea" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CityServiceLanding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cityId" TEXT NOT NULL,
    "serviceAreaId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "indexMode" TEXT NOT NULL DEFAULT 'INDEX',
    "canonicalUrl" TEXT,
    "customTitle" TEXT,
    "customDescription" TEXT,
    "customIntro" TEXT,
    "localExamples" JSONB,
    "localFaq" JSONB,
    "localProcessNotes" TEXT,
    "localDocumentNotes" TEXT,
    "aiAnswerBlock" TEXT,
    "contentScore" INTEGER NOT NULL DEFAULT 0,
    "uniquenessScore" INTEGER NOT NULL DEFAULT 0,
    "lastGeneratedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CityServiceLanding_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CityServiceLanding_serviceAreaId_fkey" FOREIGN KEY ("serviceAreaId") REFERENCES "ServiceArea" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SeoContentBlock" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serviceAreaId" TEXT,
    "cityId" TEXT,
    "landingId" TEXT,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeoContentBlock_serviceAreaId_fkey" FOREIGN KEY ("serviceAreaId") REFERENCES "ServiceArea" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoContentBlock_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SeoContentBlock_landingId_fkey" FOREIGN KEY ("landingId") REFERENCES "CityServiceLanding" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SeoAuditIssue" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "path" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "issueType" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "City_slug_key" ON "City"("slug");
CREATE UNIQUE INDEX "ServiceSeoProfile_serviceAreaId_key" ON "ServiceSeoProfile"("serviceAreaId");
CREATE UNIQUE INDEX "CityServiceLanding_cityId_serviceAreaId_key" ON "CityServiceLanding"("cityId", "serviceAreaId");
CREATE UNIQUE INDEX "CityServiceLanding_cityId_slug_key" ON "CityServiceLanding"("cityId", "slug");
CREATE INDEX "CityServiceLanding_slug_idx" ON "CityServiceLanding"("slug");
CREATE INDEX "CityServiceLanding_indexMode_isActive_idx" ON "CityServiceLanding"("indexMode", "isActive");
CREATE INDEX "SeoContentBlock_serviceAreaId_type_idx" ON "SeoContentBlock"("serviceAreaId", "type");
CREATE INDEX "SeoContentBlock_cityId_type_idx" ON "SeoContentBlock"("cityId", "type");
CREATE INDEX "SeoContentBlock_landingId_type_idx" ON "SeoContentBlock"("landingId", "type");
CREATE UNIQUE INDEX "SeoAuditIssue_path_issueType_key" ON "SeoAuditIssue"("path", "issueType");
CREATE INDEX "SeoAuditIssue_severity_status_idx" ON "SeoAuditIssue"("severity", "status");
