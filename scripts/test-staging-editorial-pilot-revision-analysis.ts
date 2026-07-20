import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";
import type { PilotKnowledgeReference, PilotRevisionAnalysisInput, PilotTargetEvidence } from "../lib/editorial/pilot-revision-types";

const ENV_PATH = ".env.staging.local";
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const MANIFEST_PATH = "var/editorial-pilot-revision-manifest-v1.json";
const CHECKSUM_PATH = "var/editorial-pilot-revision-manifest-v1.sha256";
const FORBIDDEN_FLAGS = [
  "EDITORIAL_REVISION_MUTATIONS_ENABLED",
  "EDITORIAL_STAGING_REVISION_WRITE_APPROVED",
  "EDITORIAL_STAGING_CHANGES_REQUEST_WRITE_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
  "EDITORIAL_STAGING_LEGACY_CONTENT_UPDATE_APPROVED",
  "EDITORIAL_STAGING_BACKFILL_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"
] as const;

type Env = Record<string, string | undefined> & {
  DATABASE_URL: string;
  DIRECT_URL: string;
  APP_ENV: string;
  STAGING_EXPECTED_HOST: string;
  STAGING_EXPECTED_DATABASE: string;
  STAGING_EXPECTED_PROJECT_REF: string;
};
type PrismaSql = { sql: typeof Prisma.sql };
type Snapshot = {
  appliedMigrations: number;
  failedMigrations: number;
  pendingMigrations: number;
  editorialItems: number;
  editorialRevisions: number;
  editorialTargetLinks: number;
  editorialApprovals: number;
  editorialPublications: number;
  auditLogs: number;
  inReview: number;
  legacyRowFingerprint: string;
  legacyContentFingerprint: string;
  sitemapIndexFingerprint: string;
  aclFingerprint: string;
  rlsFingerprint: string;
  privilegeFingerprint: string;
  defaultAclWarnings: number;
};

const pilotTargetSelect = {
  contentFamily: true,
  cityServiceLandingId: true,
  serviceAreaId: true,
  articleId: true,
  faqId: true,
  glossaryTermId: true,
  knowledgeDocumentId: true,
  cityServiceLanding: {
    select: {
      id: true,
      slug: true,
      isActive: true,
      indexMode: true,
      canonicalUrl: true,
      customTitle: true,
      customDescription: true,
      customIntro: true,
      localExamples: true,
      localFaq: true,
      localProcessNotes: true,
      localDocumentNotes: true,
      aiAnswerBlock: true,
      contentScore: true,
      uniquenessScore: true,
      updatedAt: true,
      city: { select: { name: true, slug: true, localContext: true } },
      serviceArea: {
        select: {
          title: true,
          slug: true,
          shortDescription: true,
          seoTitle: true,
          seoDescription: true,
          faq: true,
          requiredDocuments: true,
          processSteps: true,
          relatedServices: true
        }
      },
      seoContentBlocks: { where: { isActive: true }, orderBy: { order: "asc" }, select: { title: true, content: true, type: true } }
    }
  },
  serviceArea: {
    select: {
      id: true,
      slug: true,
      title: true,
      shortDescription: true,
      longDescription: true,
      seoTitle: true,
      seoDescription: true,
      faq: true,
      requiredDocuments: true,
      processSteps: true,
      relatedServices: true,
      isPublished: true,
      updatedAt: true
    }
  },
  article: {
    select: {
      id: true,
      slug: true,
      title: true,
      excerpt: true,
      content: true,
      category: true,
      seoTitle: true,
      seoDescription: true,
      isPublished: true,
      publishedAt: true,
      updatedAt: true
    }
  },
  faq: {
    select: { id: true, question: true, answer: true, category: true, isPublished: true, updatedAt: true }
  },
  glossaryTerm: {
    select: { id: true, term: true, slug: true, definition: true, content: true, seoTitle: true, seoDescription: true, isPublished: true, updatedAt: true }
  },
  knowledgeDocument: {
    select: { id: true, slug: true, title: true, summary: true, content: true, sourceType: true, sourceName: true, authority: true, version: true, confidenceScore: true, aiUsable: true, seoUsable: true, ragUsable: true, isPublished: true, deletedAt: true, updatedAt: true }
  }
} as const satisfies Prisma.EditorialTargetLinkSelect;

const pilotItemSelect = {
  id: true,
  version: true,
  contentFamily: true,
  workflowStatus: true,
  currentRevisionNumber: true,
  updatedAt: true,
  target: { select: pilotTargetSelect },
  revisions: {
    orderBy: { revisionNumber: "desc" },
    take: 1,
    select: {
      id: true,
      revisionNumber: true,
      sourceType: true,
      title: true,
      summary: true,
      content: true,
      structuredMetadata: true,
      contentHash: true,
      contentScore: true,
      uniquenessScore: true
    }
  },
  _count: { select: { approvals: true, publications: true } }
} as const satisfies Prisma.EditorialItemSelect;

type PilotItemRow = Prisma.EditorialItemGetPayload<{ select: typeof pilotItemSelect }>;
type PilotTargetRow = Prisma.EditorialTargetLinkGetPayload<{ select: typeof pilotTargetSelect }>;

async function main() {
  const env = loadAndValidateEnvironment();
  if (process.argv[2] === "worker") await worker(env);
  else parent(env);
}

function parent(env: Env) {
  let generatedPostgresClient = false;
  try {
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    generatedPostgresClient = true;
    const result = runNpx(["tsx", "scripts/test-staging-editorial-pilot-revision-analysis.ts", "worker"], env, "staging_pilot_revision_worker");
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    assert.equal(result.status, 0, "staging_pilot_revision_worker_failed");
  } finally {
    if (generatedPostgresClient) runSqliteGenerate();
  }
}

async function worker(env: Env) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const {
    createEditorialPilotRevisionManifest,
    validatePilotRevisionManifestSafety
  } = await import("../lib/editorial/pilot-revision-analysis");
  const prisma = new PrismaClient({ datasources: { db: { url: withReadOnlyOptions(env.DIRECT_URL) } } });
  try {
    const before = await readSnapshot(prisma, Prisma);
    assertBaseline(before);
    assert.equal(await postgresMajor(prisma, Prisma), 17, "staging_postgres_major_mismatch");
    await assertSecurity(prisma, Prisma);

    const transactionResult = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`);
      const transactionSettings = await tx.$queryRaw<Array<{ read_only: string; isolation_level: string }>>(Prisma.sql`
        SELECT current_setting('transaction_read_only') AS read_only, current_setting('transaction_isolation') AS isolation_level
      `);
      assert.equal(transactionSettings[0]?.read_only, "on", "staging_transaction_not_read_only");
      assert.equal(transactionSettings[0]?.isolation_level, "repeatable read", "staging_transaction_isolation_mismatch");

      const [items, knowledgeRows] = await Promise.all([
        tx.editorialItem.findMany({ orderBy: [{ contentFamily: "asc" }, { id: "asc" }], select: pilotItemSelect }),
        tx.knowledgeDocument.findMany({
          where: { deletedAt: null, isPublished: true, OR: [{ aiUsable: true }, { ragUsable: true }, { seoUsable: true }] },
          orderBy: { id: "asc" },
          select: {
            id: true,
            title: true,
            summary: true,
            content: true,
            sourceType: true,
            sourceName: true,
            authority: true,
            version: true,
            confidenceScore: true,
            isPublished: true,
            aiUsable: true,
            seoUsable: true,
            ragUsable: true,
            deletedAt: true
          }
        })
      ]);
      assert.equal(items.length, 68, "staging_pilot_inventory_count_mismatch");
      const knowledgeReferences: PilotKnowledgeReference[] = knowledgeRows.map((row) => ({
        rawId: row.id,
        title: row.title,
        summary: row.summary,
        content: row.content,
        sourceType: String(row.sourceType),
        sourceName: row.sourceName,
        authority: row.authority,
        version: row.version,
        confidenceScore: row.confidenceScore,
        isPublished: row.isPublished,
        aiUsable: row.aiUsable,
        seoUsable: row.seoUsable,
        ragUsable: row.ragUsable,
        deletedAt: row.deletedAt
      }));
      const inputs = items.map((row) => toAnalysisInput(row, knowledgeReferences));
      const baselineFingerprint = editorialBaselineFingerprint(before);
      const generatedAt = new Date();
      const first = createEditorialPilotRevisionManifest({
        generatedAt,
        environment: "staging",
        projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
        postgresMajor: 17,
        appliedMigrationCount: before.appliedMigrations,
        editorialBaselineFingerprint: baselineFingerprint,
        inputs,
        candidateCount: 5
      });
      const second = createEditorialPilotRevisionManifest({
        generatedAt: new Date(generatedAt.getTime() + 1_000),
        environment: "staging",
        projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
        postgresMajor: 17,
        appliedMigrationCount: before.appliedMigrations,
        editorialBaselineFingerprint: baselineFingerprint,
        inputs,
        candidateCount: 5
      });
      assert.equal(first.manifestChecksum, second.manifestChecksum, "pilot_manifest_checksum_not_deterministic");
      assert.equal(first.sourceSnapshotFingerprint, second.sourceSnapshotFingerprint, "pilot_source_snapshot_not_deterministic");
      assert.deepEqual(first.candidates.map(candidateIdentity), second.candidates.map(candidateIdentity), "pilot_candidate_order_not_deterministic");
      const forbiddenValues = [
        ...items.flatMap((item) => [item.id, item.revisions[0]?.id ?? "", targetRawId(item.target)]),
        ...knowledgeRows.map((row) => row.id)
      ];
      validatePilotRevisionManifestSafety(first, forbiddenValues);
      return { manifest: first, familyDistribution: countBy(first.candidates.map((candidate) => candidate.contentFamily)) };
    }, { maxWait: 5_000, timeout: 45_000 });

    const primary = transactionResult.manifest.candidates.find((candidate) => candidate.selectionDisposition === "PRIMARY_PILOT");
    assert.ok(primary?.proposedRevision, "primary_pilot_draft_missing");
    assert.equal(transactionResult.manifest.candidateCount >= 3 && transactionResult.manifest.candidateCount <= 5, true, "pilot_candidate_count_out_of_range");
    assert.ok(Object.keys(transactionResult.familyDistribution).length >= 3, "pilot_family_diversity_missing");
    assert.equal(primary.proposedRevision.proposedRevisionNumber, 2, "pilot_revision_number_mismatch");
    assert.equal(primary.proposedRevision.proposedRevisionSource, "HUMAN", "pilot_revision_source_mismatch");
    assert.equal(primary.proposedRevision.proposedFinalStatus, "IN_REVIEW", "pilot_final_status_mismatch");
    assert.equal(primary.proposedRevision.contentScore, null, "pilot_content_score_must_be_null");
    assert.equal(primary.proposedRevision.uniquenessScore, null, "pilot_uniqueness_score_must_be_null");
    assert.equal(primary.proposedRevision.qualityEvaluation, "PENDING_REMEASUREMENT", "pilot_quality_state_mismatch");

    mkdirSync("var", { recursive: true });
    const manifestJson = `${JSON.stringify(transactionResult.manifest, null, 2)}\n`;
    writeFileSync(MANIFEST_PATH, manifestJson, "utf8");
    writeFileSync(CHECKSUM_PATH, `${transactionResult.manifest.manifestChecksum}\n`, "utf8");

    const after = await readSnapshot(prisma, Prisma);
    assert.deepEqual(after, before, "staging_pilot_analysis_metadata_changed");
    console.log(JSON.stringify({
      status: "pass",
      targetIdentity: "matched",
      environment: "staging",
      fingerprint: "matched",
      postgresMajor: 17,
      baseline: "68/68/68/0/0",
      inReview: before.inReview,
      analysisApproval: "present",
      mutationApprovals: "absent",
      candidateCount: transactionResult.manifest.candidateCount,
      representedFamilies: Object.keys(transactionResult.familyDistribution).length,
      familyDistribution: transactionResult.familyDistribution,
      primaryPilotSelected: true,
      sourceAdequacy: primary.sourceAdequacy.toLowerCase(),
      legalRiskLevel: primary.legalRiskLevel.toLowerCase(),
      exactDraftPrepared: true,
      proposedRevision: primary.proposedRevision.proposedRevisionNumber,
      proposedSource: primary.proposedRevision.proposedRevisionSource,
      proposedFinalStatus: primary.proposedRevision.proposedFinalStatus,
      qualityEvaluation: primary.proposedRevision.qualityEvaluation,
      provisionalContentQuality: primary.proposedRevision.provisionalEvaluation.provisionalContentQuality,
      provisionalUniquenessRisk: primary.proposedRevision.provisionalEvaluation.provisionalUniquenessRisk,
      manifestChecksum: transactionResult.manifest.manifestChecksum,
      manifestByteSize: Buffer.byteLength(manifestJson, "utf8"),
      deterministic: true,
      prePostMetadata: "unchanged",
      writes: 0
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

function toAnalysisInput(row: PilotItemRow, knowledgeReferences: readonly PilotKnowledgeReference[]): PilotRevisionAnalysisInput {
  const revision = row.revisions[0];
  assert.ok(revision, "pilot_current_revision_missing");
  assert.ok(row.target, "pilot_target_link_missing");
  return {
    rawItemId: row.id,
    rawRevisionId: revision.id,
    contentFamily: row.contentFamily,
    workflowStatus: String(row.workflowStatus),
    itemVersion: row.version,
    currentRevisionNumber: row.currentRevisionNumber,
    revisionNumber: revision.revisionNumber,
    revisionSource: String(revision.sourceType),
    title: revision.title,
    summary: revision.summary,
    content: revision.content,
    structuredMetadata: revision.structuredMetadata,
    contentScore: revision.contentScore,
    uniquenessScore: revision.uniquenessScore,
    contentHash: revision.contentHash,
    updatedAt: row.updatedAt,
    approvalCount: row._count.approvals,
    publicationCount: row._count.publications,
    target: toTargetEvidence(row.target),
    knowledgeReferences
  };
}

function toTargetEvidence(target: PilotTargetRow): PilotTargetEvidence {
  if (target.cityServiceLanding) {
    const row = target.cityServiceLanding;
    return {
      rawTargetId: row.id,
      targetType: "CityServiceLanding",
      targetFamily: target.contentFamily,
      targetExists: true,
      legacyServingActive: row.isActive && String(row.indexMode) === "INDEX",
      slugPresent: Boolean(row.city.slug && row.slug),
      canonicalPresent: Boolean(row.canonicalUrl || (row.city.slug && row.slug)),
      seoTitle: row.customTitle ?? row.serviceArea.seoTitle,
      seoDescription: row.customDescription ?? row.serviceArea.seoDescription,
      processSteps: uniqueStrings([...stringArray(row.serviceArea.processSteps), row.localProcessNotes]),
      requiredDocuments: uniqueStrings([...stringArray(row.serviceArea.requiredDocuments), row.localDocumentNotes]),
      faqs: uniqueFaqs([...faqArray(row.serviceArea.faq), ...faqArray(row.localFaq)]),
      localContext: uniqueStrings([row.customIntro, row.city.localContext, row.aiAnswerBlock, ...row.seoContentBlocks.map((block) => `${block.title}: ${block.content}`)]),
      examples: stringArray(row.localExamples),
      internalLinks: stringArray(row.serviceArea.relatedServices),
      updatedAt: row.updatedAt
    };
  }
  if (target.serviceArea) {
    const row = target.serviceArea;
    return {
      rawTargetId: row.id,
      targetType: "ServiceArea",
      targetFamily: target.contentFamily,
      targetExists: true,
      legacyServingActive: row.isPublished,
      slugPresent: Boolean(row.slug),
      canonicalPresent: Boolean(row.slug),
      seoTitle: row.seoTitle,
      seoDescription: row.seoDescription,
      processSteps: stringArray(row.processSteps),
      requiredDocuments: stringArray(row.requiredDocuments),
      faqs: faqArray(row.faq),
      localContext: [],
      examples: [],
      internalLinks: stringArray(row.relatedServices),
      updatedAt: row.updatedAt
    };
  }
  if (target.article) {
    const row = target.article;
    return {
      rawTargetId: row.id,
      targetType: "Article",
      targetFamily: target.contentFamily,
      targetExists: true,
      legacyServingActive: row.isPublished,
      slugPresent: Boolean(row.slug),
      canonicalPresent: Boolean(row.slug),
      seoTitle: row.seoTitle,
      seoDescription: row.seoDescription,
      processSteps: [],
      requiredDocuments: [],
      faqs: [],
      localContext: [],
      examples: [],
      internalLinks: [],
      updatedAt: row.updatedAt
    };
  }
  if (target.faq) {
    const row = target.faq;
    return {
      rawTargetId: row.id,
      targetType: "FAQ",
      targetFamily: target.contentFamily,
      targetExists: true,
      legacyServingActive: row.isPublished,
      slugPresent: true,
      canonicalPresent: true,
      seoTitle: row.question,
      seoDescription: row.answer,
      processSteps: [],
      requiredDocuments: [],
      faqs: [{ question: row.question, answer: row.answer }],
      localContext: [],
      examples: [],
      internalLinks: [],
      updatedAt: row.updatedAt
    };
  }
  if (target.glossaryTerm) {
    const row = target.glossaryTerm;
    return {
      rawTargetId: row.id,
      targetType: "GlossaryTerm",
      targetFamily: target.contentFamily,
      targetExists: true,
      legacyServingActive: row.isPublished,
      slugPresent: Boolean(row.slug),
      canonicalPresent: Boolean(row.slug),
      seoTitle: row.seoTitle,
      seoDescription: row.seoDescription,
      processSteps: [],
      requiredDocuments: [],
      faqs: [],
      localContext: [],
      examples: [],
      internalLinks: [],
      updatedAt: row.updatedAt
    };
  }
  if (target.knowledgeDocument) {
    const row = target.knowledgeDocument;
    return {
      rawTargetId: row.id,
      targetType: "KnowledgeDocument",
      targetFamily: target.contentFamily,
      targetExists: true,
      legacyServingActive: row.isPublished && row.deletedAt === null,
      slugPresent: Boolean(row.slug),
      canonicalPresent: false,
      seoTitle: row.title,
      seoDescription: row.summary,
      processSteps: [],
      requiredDocuments: [],
      faqs: [],
      localContext: [],
      examples: [],
      internalLinks: [],
      updatedAt: row.updatedAt
    };
  }
  throw new Error("pilot_target_relation_missing");
}

async function readSnapshot(prisma: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<Array<{
    applied_migrations: bigint;
    failed_migrations: bigint;
    editorial_items: bigint;
    editorial_revisions: bigint;
    editorial_target_links: bigint;
    editorial_approvals: bigint;
    editorial_publications: bigint;
    audit_logs: bigint;
    in_review: bigint;
    legacy_row_fingerprint: string;
    legacy_content_fingerprint: string;
    sitemap_index_fingerprint: string;
    acl_fingerprint: string;
    rls_fingerprint: string;
    privilege_fingerprint: string;
    default_acl_warnings: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied_migrations,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM "EditorialItem") AS editorial_items,
      (SELECT COUNT(*) FROM "EditorialRevision") AS editorial_revisions,
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS editorial_target_links,
      (SELECT COUNT(*) FROM "EditorialApproval") AS editorial_approvals,
      (SELECT COUNT(*) FROM "EditorialPublication") AS editorial_publications,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_logs,
      (SELECT COUNT(*) FROM "EditorialItem" WHERE "workflowStatus" = 'IN_REVIEW') AS in_review,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || state, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, "isPublished"::text AS state FROM "ServiceArea"
          UNION ALL SELECT 'article', id, "isPublished"::text || ':' || COALESCE("publishedAt"::text, '') FROM "Article"
          UNION ALL SELECT 'faq', id, "isPublished"::text FROM "FAQ"
          UNION ALL SELECT 'glossary', id, "isPublished"::text FROM "GlossaryTerm"
          UNION ALL SELECT 'landing', id, "isActive"::text || ':' || "indexMode"::text FROM "CityServiceLanding"
        ) legacy_rows
      ) AS legacy_row_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || body, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, title || ':' || "shortDescription" || ':' || "longDescription" || ':' || "seoTitle" || ':' || "seoDescription" AS body FROM "ServiceArea"
          UNION ALL SELECT 'article', id, title || ':' || excerpt || ':' || content || ':' || COALESCE("seoTitle", '') || ':' || COALESCE("seoDescription", '') FROM "Article"
          UNION ALL SELECT 'faq', id, question || ':' || answer || ':' || category FROM "FAQ"
          UNION ALL SELECT 'glossary', id, term || ':' || definition || ':' || COALESCE(content, '') FROM "GlossaryTerm"
          UNION ALL SELECT 'landing', id, COALESCE("customTitle", '') || ':' || COALESCE("customDescription", '') || ':' || COALESCE("customIntro", '') || ':' || COALESCE("aiAnswerBlock", '') FROM "CityServiceLanding"
        ) legacy_content
      ) AS legacy_content_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || state, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, slug || ':' || "isPublished"::text AS state FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug || ':' || "isPublished"::text FROM "Article"
          UNION ALL SELECT 'glossary', id, slug || ':' || "isPublished"::text FROM "GlossaryTerm"
          UNION ALL SELECT 'landing', id, slug || ':' || "isActive"::text || ':' || "indexMode"::text || ':' || COALESCE("canonicalUrl", '') FROM "CityServiceLanding"
        ) sitemap_rows
      ) AS sitemap_index_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      ) AS acl_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (SELECT schemaname, tablename, COUNT(*) AS policy_count FROM pg_policies GROUP BY schemaname, tablename) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public'
      ) AS rls_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(object_kind || ':' || object_name || ':' || grantee || ':' || privilege_type, '|' ORDER BY object_kind, object_name, grantee, privilege_type), ''))
        FROM (
          SELECT 'table' AS object_kind, table_name AS object_name, grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'public'
          UNION ALL SELECT 'sequence', object_name, grantee, privilege_type FROM information_schema.role_usage_grants WHERE object_schema = 'public'
        ) grants
      ) AS privilege_fingerprint,
      (
        SELECT COUNT(*)
        FROM pg_default_acl d
        JOIN LATERAL aclexplode(d.defaclacl) acl ON true
        JOIN pg_roles r ON r.oid = acl.grantee
        WHERE r.rolname IN ('anon', 'authenticated')
      ) AS default_acl_warnings
  `);
  const row = rows[0];
  assert.ok(row, "staging_snapshot_missing");
  return {
    appliedMigrations: Number(row.applied_migrations),
    failedMigrations: Number(row.failed_migrations),
    pendingMigrations: localPostgresMigrations() - Number(row.applied_migrations),
    editorialItems: Number(row.editorial_items),
    editorialRevisions: Number(row.editorial_revisions),
    editorialTargetLinks: Number(row.editorial_target_links),
    editorialApprovals: Number(row.editorial_approvals),
    editorialPublications: Number(row.editorial_publications),
    auditLogs: Number(row.audit_logs),
    inReview: Number(row.in_review),
    legacyRowFingerprint: row.legacy_row_fingerprint,
    legacyContentFingerprint: row.legacy_content_fingerprint,
    sitemapIndexFingerprint: row.sitemap_index_fingerprint,
    aclFingerprint: row.acl_fingerprint,
    rlsFingerprint: row.rls_fingerprint,
    privilegeFingerprint: row.privilege_fingerprint,
    defaultAclWarnings: Number(row.default_acl_warnings)
  };
}

function assertBaseline(snapshot: Snapshot) {
  assert.equal(snapshot.appliedMigrations, 6, "staging_applied_migration_mismatch");
  assert.equal(snapshot.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(snapshot.pendingMigrations, 0, "staging_pending_migration_detected");
  assert.equal(snapshot.editorialItems, 68, "staging_editorial_item_mismatch");
  assert.equal(snapshot.editorialRevisions, 68, "staging_editorial_revision_mismatch");
  assert.equal(snapshot.editorialTargetLinks, 68, "staging_editorial_target_mismatch");
  assert.equal(snapshot.editorialApprovals, 0, "staging_editorial_approval_mismatch");
  assert.equal(snapshot.editorialPublications, 0, "staging_editorial_publication_mismatch");
  assert.equal(snapshot.inReview, 68, "staging_in_review_mismatch");
  assert.equal(snapshot.defaultAclWarnings, 96, "staging_default_acl_warning_mismatch");
}

async function assertSecurity(prisma: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ rls_enabled: bigint; policy_count: bigint; role_privileges: bigint; sequence_privileges: bigint }>>(Prisma.sql`
    WITH editorial_tables(table_name) AS (
      VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')
    )
    SELECT
      (SELECT COUNT(*) FROM editorial_tables t JOIN pg_class c ON c.relname = t.table_name JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' WHERE c.relrowsecurity) AS rls_enabled,
      (SELECT COUNT(*) FROM editorial_tables t JOIN pg_policies p ON p.tablename = t.table_name AND p.schemaname = 'public') AS policy_count,
      (
        SELECT COUNT(*) FROM editorial_tables t JOIN pg_class c ON c.relname = t.table_name JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        LEFT JOIN LATERAL aclexplode(c.relacl) acl ON true LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
        WHERE acl.grantee = 0 OR grantee.rolname IN ('anon', 'authenticated')
      ) AS role_privileges,
      (
        SELECT COUNT(*) FROM pg_class seq JOIN pg_namespace n ON n.oid = seq.relnamespace AND n.nspname = 'public'
        LEFT JOIN LATERAL aclexplode(seq.relacl) acl ON true LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
        WHERE seq.relkind = 'S' AND (acl.grantee = 0 OR grantee.rolname IN ('anon', 'authenticated'))
      ) AS sequence_privileges
  `);
  const row = rows[0];
  assert.equal(Number(row?.rls_enabled ?? 0), 5, "staging_rls_mismatch");
  assert.equal(Number(row?.policy_count ?? 0), 0, "staging_policy_mismatch");
  assert.equal(Number(row?.role_privileges ?? 0), 0, "staging_privilege_mismatch");
  assert.equal(Number(row?.sequence_privileges ?? 0), 0, "staging_sequence_privilege_mismatch");
}

async function postgresMajor(prisma: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnv(readFileSync(ENV_PATH, "utf8"));
  const env = { ...fileEnv, ...process.env };
  assert.equal(process.env.EDITORIAL_STAGING_PILOT_REVISION_ANALYSIS_APPROVED, "true", "pilot_revision_analysis_approval_required");
  for (const flag of FORBIDDEN_FLAGS) assert.notEqual(env[flag], "true", `${flag.toLowerCase()}_forbidden`);
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);
  assertEnv(env);
  assert.equal(env.APP_ENV, "staging", "staging_app_env_required");
  assert.equal(env.STAGING_EXPECTED_PROVIDER, "supabase", "staging_supabase_provider_required");
  const databaseUrl = parsePostgresUrl(env.DATABASE_URL);
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const expectedRef = env.STAGING_EXPECTED_PROJECT_REF.toLowerCase();
  assert.equal(fingerprint(expectedRef), EXPECTED_PROJECT_FINGERPRINT, "staging_project_fingerprint_mismatch");
  assert.ok(isSupabase(databaseUrl) && isSupabase(directUrl), "staging_supabase_url_required");
  assert.ok(hasProjectRef(databaseUrl, expectedRef) && hasProjectRef(directUrl, expectedRef), "staging_project_ref_mismatch");
  assert.equal(databaseName(databaseUrl), env.STAGING_EXPECTED_DATABASE, "staging_database_mismatch");
  assert.equal(databaseName(directUrl), env.STAGING_EXPECTED_DATABASE, "staging_direct_database_mismatch");
  assert.ok(hostMatches(databaseUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_host_mismatch");
  assert.ok(hostMatches(directUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_direct_host_mismatch");
  assert.equal(hasProductionSignal(databaseUrl, expectedRef) || hasProductionSignal(directUrl, expectedRef), false, "production_signal_rejected");
  return env;
}

function assertEnv(env: Record<string, string | undefined>): asserts env is Env {
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key]);
}

function parseEnv(source: string) {
  const env: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 1) continue;
    env[trimmed.slice(0, index)] = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
  }
  return env;
}

function withReadOnlyOptions(value: string) {
  const url = parsePostgresUrl(value);
  url.searchParams.set("options", "-c default_transaction_read_only=on -c default_transaction_isolation=repeatable\\ read -c statement_timeout=45000 -c lock_timeout=5000");
  return url.toString();
}

function parsePostgresUrl(value: string) {
  const url = new URL(value);
  assert.ok(url.protocol === "postgresql:" || url.protocol === "postgres:", "postgres_url_required");
  return url;
}

function databaseName(url: URL) {
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

function isSupabase(url: URL) {
  return /(^|\.)supabase\.(com|co)$/.test(url.hostname.toLowerCase());
}

function hasProjectRef(url: URL, expectedRef: string) {
  const username = decodeURIComponent(url.username).toLowerCase();
  return url.hostname.toLowerCase().split(".").includes(expectedRef) || username.split(/[._-]/).includes(expectedRef) || username.endsWith(`.${expectedRef}`);
}

function hostMatches(host: string, contract: string, projectRef: string) {
  const normalizedHost = host.toLowerCase().replace(/\.$/, "");
  const normalizedContract = contract.toLowerCase().replace(/\.$/, "").replaceAll("{project_ref}", projectRef).replaceAll("<project_ref>", projectRef).replace(/^\*\./, "");
  return normalizedHost === normalizedContract || normalizedHost.endsWith(`.${normalizedContract}`);
}

function hasProductionSignal(url: URL, expectedRef: string) {
  const scrubbed = [url.hostname, decodeURIComponent(url.username), databaseName(url)].join(" ").toLowerCase().replaceAll(expectedRef, "");
  return /(^|[._\-\s])(prod|production|live)([._\-\s]|$)/.test(scrubbed);
}

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

function editorialBaselineFingerprint(snapshot: Snapshot) {
  return createHash("sha256").update([
    snapshot.editorialItems,
    snapshot.editorialRevisions,
    snapshot.editorialTargetLinks,
    snapshot.editorialApprovals,
    snapshot.editorialPublications,
    snapshot.inReview,
    snapshot.legacyContentFingerprint,
    snapshot.sitemapIndexFingerprint
  ].join(":" )).digest("hex");
}

function localPostgresMigrations() {
  return readdirSync("prisma/postgresql/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(`prisma/postgresql/migrations/${entry.name}/migration.sql`)).length;
}

function stringArray(value: Prisma.JsonValue | string | null | undefined) {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === "string") return entry.trim() ? [entry.trim()] : [];
    if (!isRecord(entry)) return [];
    for (const key of ["title", "label", "name", "text", "content", "description", "step", "document"]) {
      const candidate = entry[key];
      if (typeof candidate === "string" && candidate.trim()) return [candidate.trim()];
    }
    return [];
  });
}

function faqArray(value: Prisma.JsonValue | null | undefined) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const question = firstString(entry, ["question", "title", "q"]);
    const answer = firstString(entry, ["answer", "content", "a"]);
    return question && answer ? [{ question, answer }] : [];
  });
}

function uniqueStrings(values: readonly (string | null | undefined)[]) {
  return [...new Set(values.map((value) => value?.trim() ?? "").filter(Boolean))];
}

function uniqueFaqs(values: readonly { question: string; answer: string }[]) {
  const map = new Map<string, { question: string; answer: string }>();
  for (const item of values) map.set(`${item.question.trim()}\u001f${item.answer.trim()}`, { question: item.question.trim(), answer: item.answer.trim() });
  return [...map.values()];
}

function firstString(record: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function targetRawId(target: PilotTargetRow | null) {
  if (!target) return "";
  return target.cityServiceLandingId ?? target.serviceAreaId ?? target.articleId ?? target.faqId ?? target.glossaryTermId ?? target.knowledgeDocumentId ?? "";
}

function candidateIdentity(candidate: { itemIdentityFingerprint: string; currentStateFingerprint: string; rank: number }) {
  return [candidate.rank, candidate.itemIdentityFingerprint, candidate.currentStateFingerprint];
}

function countBy(values: readonly string[]) {
  return [...values].sort().reduce<Record<string, number>>((result, value) => {
    result[value] = (result[value] ?? 0) + 1;
    return result;
  }, {});
}

function runNpx(args: string[], env: Env, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env,
    secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_HOST, env.STAGING_EXPECTED_PROJECT_REF]
  });
}

function runSqliteGenerate() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite_prisma_generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined },
    secrets: []
  });
}

function runCommand(command: string, args: string[], options: { label: string; env: Record<string, string | undefined>; secrets: readonly string[] }) {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitize(result.stdout ?? "", options.secrets);
  const stderr = sanitize(result.stderr ?? "", options.secrets);
  if (result.error) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets)}`);
  if (typeof result.status === "number" && result.status !== 0) throw new Error(`${options.label}_failed:${stdout}${stderr}`);
  return { status: result.status, stdout, stderr };
}

function sanitize(value: string, secrets: readonly (string | undefined)[]) {
  let clean = value;
  for (const secret of secrets) if (secret) clean = clean.split(secret).join("[redacted]");
  return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? sanitize(error.message, []) : "staging_pilot_revision_analysis_failed");
    process.exitCode = 1;
  });
}
