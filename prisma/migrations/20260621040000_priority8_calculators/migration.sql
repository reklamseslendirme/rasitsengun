ALTER TABLE "Lead" ADD COLUMN "calculatorSlug" TEXT;

CREATE TABLE "CalculatorTool" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "seoTitle" TEXT NOT NULL,
    "seoDescription" TEXT NOT NULL,
    "disclaimer" TEXT NOT NULL,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "formulaVersion" TEXT NOT NULL DEFAULT 'v1',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "CalculationResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "calculatorSlug" TEXT NOT NULL,
    "inputData" JSONB NOT NULL,
    "resultData" JSONB NOT NULL,
    "visitorId" TEXT,
    "userId" TEXT,
    "leadId" TEXT,
    "sourcePath" TEXT NOT NULL,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CalculationResult_calculatorSlug_fkey" FOREIGN KEY ("calculatorSlug") REFERENCES "CalculatorTool" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CalculationResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "CalculationResult_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CalculatorTool_slug_key" ON "CalculatorTool"("slug");
CREATE INDEX "CalculatorTool_category_isPublished_idx" ON "CalculatorTool"("category", "isPublished");
CREATE INDEX "CalculationResult_calculatorSlug_createdAt_idx" ON "CalculationResult"("calculatorSlug", "createdAt");
CREATE INDEX "CalculationResult_leadId_idx" ON "CalculationResult"("leadId");
CREATE INDEX "CalculationResult_visitorId_idx" ON "CalculationResult"("visitorId");
