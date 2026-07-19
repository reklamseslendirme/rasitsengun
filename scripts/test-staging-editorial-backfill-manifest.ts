import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";
import {
  createEditorialBackfillManifest,
  validateManifestSanitization,
  type EditorialBackfillSourceModel,
  type EditorialBackfillSourceRow,
  type EditorialBackfillTargetKind
} from "../lib/editorial/backfill-manifest";
import type { EditorialContentFamily } from "../lib/editorial/content-family-registry";

const ENV_PATH = ".env.staging.local";
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const EXPECTED_PUBLIC_CANDIDATES = 68;
const EDITORIAL_TABLES = ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"] as const;
const MANIFEST_DIR = path.join(process.cwd(), "var");
const MANIFEST_PATH = path.join(MANIFEST_DIR, "editorial-backfill-manifest-v1.json");
const CHECKSUM_PATH = path.join(MANIFEST_DIR, "editorial-backfill-manifest-v1.sha256");
const WRITE_APPROVAL_FLAGS = [
  "EDITORIAL_STAGING_BACKFILL_APPROVED",
  "EDITORIAL_STAGING_LEGACY_LINK_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_STAGING_SECURITY_HARDENING_APPROVED",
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
type CommandResult = { status: number | null; stdout: string; stderr: string };
type QueryClient = Pick<PrismaClientType, "$queryRaw">;
type PrismaSql = { sql: typeof Prisma.sql; TransactionIsolationLevel: typeof Prisma.TransactionIsolationLevel };
type Snapshot = {
  appliedMigrations: number;
  failedMigrations: number;
  pendingMigrations: number;
  editorialTables: number;
  editorialRows: number;
  users: number;
  superAdmins: number;
  auditLogs: number;
  legacyRows: Record<EditorialBackfillSourceModel | "ContentDraft", number>;
  publicCandidates: number;
  legacyAggregateFingerprint: string;
  sitemapCandidates: number;
  tablePrivilegeFingerprint: string;
  sequencePrivilegeFingerprint: string;
  rlsPolicyFingerprint: string;
  defaultAclFingerprint: string;
  defaultAclOutOfScopeWarnings: number;
};
type DbSourceRow = {
  source_model: EditorialBackfillSourceModel;
  raw_primary_key: string;
  updated_at: Date | string | null;
  normalized_status: string;
  content_material: string;
  metadata_material: string;
  proposed_content_family: EditorialContentFamily;
  target_kind: EditorialBackfillTargetKind;
  public_candidate: boolean;
  draft_candidate: boolean;
  archived_candidate: boolean;
  existing_target_link: boolean;
  duplicate_target_detected: boolean;
  orphan_detected: boolean;
  family_mismatch_detected: boolean;
  missing_required_source: boolean;
  source_requirements_satisfied: boolean;
  content_score: number | null;
  uniqueness_score: number | null;
  author_present: boolean;
  proposed_actor_resolution: EditorialBackfillSourceRow["proposedActorResolution"];
  ai_draft_candidate: boolean;
};
type AnalysisResult = {
  before: Snapshot;
  after: Snapshot;
  modelPublicCounts: Record<EditorialBackfillSourceModel, number>;
  manifestChecksum: string;
  manifestByteSize: number;
  sourceSnapshotFingerprint: string;
  batchCount: number;
  summary: {
    totalManifestEntries: number;
    safeCreateCandidates: number;
    reapprovalRequired: number;
    manualReview: number;
    duplicateBlockers: number;
    orphanBlockers: number;
    familyMismatchBlockers: number;
    missingSourceBlockers: number;
    privateInternalNotes: number;
  };
};

async function main() {
  const env = loadAndValidateEnvironment();
  if (process.argv[2] === "worker") {
    await runWorker(env);
  } else {
    runParent(env);
  }
}

function runParent(env: Env) {
  let generatedPostgresClient = false;
  try {
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    generatedPostgresClient = true;
    const worker = runNpx(["tsx", "scripts/test-staging-editorial-backfill-manifest.ts", "worker"], env, "staging_editorial_backfill_manifest_worker");
    process.stdout.write(worker.stdout);
    process.stderr.write(worker.stderr);
  } finally {
    if (generatedPostgresClient) runSqliteGenerate();
  }
}

async function runWorker(env: Env) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: withReadOnlyOptions(env.DIRECT_URL) } } });
  try {
    const result = await analyzeStaging(prisma, Prisma);
    console.log(JSON.stringify(safeSummary(result), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

async function analyzeStaging(prisma: PrismaClientType, Prisma: PrismaSql): Promise<AnalysisResult> {
  const before = await readSnapshot(prisma, Prisma);
  const postgresMajor = await readPostgresMajor(prisma, Prisma);
  assert.equal(postgresMajor, 17, "staging_postgres_major_mismatch");
  assert.equal(before.appliedMigrations, 6, "staging_applied_migration_count_mismatch");
  assert.equal(before.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(before.pendingMigrations, 0, "staging_pending_migrations_detected");
  assert.equal(before.editorialTables, EDITORIAL_TABLES.length, "staging_editorial_table_count_mismatch");
  assert.equal(before.editorialRows, 0, "staging_editorial_rows_not_empty");
  assert.equal(before.publicCandidates, EXPECTED_PUBLIC_CANDIDATES, "public_candidate_count_mismatch");

  const rows = await prisma.$transaction(async (transaction) => readSourceRows(transaction, Prisma), {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable
  });
  assert.equal(rows.filter((row) => row.publicCandidate).length, EXPECTED_PUBLIC_CANDIDATES, "manifest_public_candidate_count_mismatch");

  const manifest = createEditorialBackfillManifest({
    generatedAt: new Date(),
    environment: "staging",
    projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
    postgresMajor,
    appliedMigrationCount: before.appliedMigrations,
    editorialTablesExpectedEmpty: before.editorialRows === 0,
    rows
  });
  const repeatManifest = createEditorialBackfillManifest({
    generatedAt: new Date(Date.now() + 60_000),
    environment: "staging",
    projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
    postgresMajor,
    appliedMigrationCount: before.appliedMigrations,
    editorialTablesExpectedEmpty: before.editorialRows === 0,
    rows
  });
  assert.equal(repeatManifest.manifestChecksum, manifest.manifestChecksum, "manifest_checksum_not_deterministic");
  assert.equal(repeatManifest.sourceSnapshotFingerprint, manifest.sourceSnapshotFingerprint, "source_snapshot_fingerprint_not_deterministic");
  assert.equal(manifest.summary.approvalRecordsProposed, 0, "approval_records_must_not_be_proposed");
  assert.equal(manifest.summary.publicationRecordsProposed, 0, "publication_records_must_not_be_proposed");
  validateManifestSanitization(manifest, forbiddenStagingValues(rows));

  mkdirSync(MANIFEST_DIR, { recursive: true });
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  writeFileSync(CHECKSUM_PATH, `${manifest.manifestChecksum}\n`, { encoding: "utf8", mode: 0o600 });
  const checksumFromFile = createHash("sha256").update(readFileSync(MANIFEST_PATH)).digest("hex");
  assert.ok(checksumFromFile.length === 64, "manifest_file_checksum_invalid");

  const after = await readSnapshot(prisma, Prisma);
  assert.deepEqual(after, before, "staging_metadata_changed_after_manifest_analysis");
  const byteSize = statSync(MANIFEST_PATH).size;
  assert.ok(byteSize > 0, "manifest_file_empty");

  return {
    before,
    after,
    modelPublicCounts: manifest.summary.publicBySourceModel,
    manifestChecksum: manifest.manifestChecksum,
    manifestByteSize: byteSize,
    sourceSnapshotFingerprint: manifest.sourceSnapshotFingerprint,
    batchCount: manifest.batchCount,
    summary: {
      totalManifestEntries: manifest.totalManifestEntries,
      safeCreateCandidates: manifest.summary.safeCreateCandidates,
      reapprovalRequired: manifest.summary.reapprovalRequired,
      manualReview: manifest.summary.manualReview,
      duplicateBlockers: manifest.summary.duplicateBlockers,
      orphanBlockers: manifest.summary.orphanBlockers,
      familyMismatchBlockers: manifest.summary.familyMismatchBlockers,
      missingSourceBlockers: manifest.summary.missingSourceBlockers,
      privateInternalNotes: manifest.summary.privateInternalNotes
    }
  };
}

async function readSourceRows(prisma: QueryClient, Prisma: PrismaSql): Promise<EditorialBackfillSourceRow[]> {
  const rows = await prisma.$queryRaw<DbSourceRow[]>(Prisma.sql`
    SELECT * FROM (
      SELECT
        'CityServiceLanding' AS source_model,
        l.id AS raw_primary_key,
        l."updatedAt" AS updated_at,
        CASE WHEN l."isActive" AND l."indexMode" = 'INDEX'::"IndexMode" THEN 'PUBLIC' WHEN NOT l."isActive" THEN 'ARCHIVED_OR_INACTIVE' ELSE 'DRAFT_OR_NOINDEX' END AS normalized_status,
        concat_ws('|', l.slug, COALESCE(l."customTitle", ''), COALESCE(l."customDescription", ''), COALESCE(l."customIntro", ''), COALESCE(l."aiAnswerBlock", ''), COALESCE(l."localProcessNotes", ''), COALESCE(l."localDocumentNotes", '')) AS content_material,
        concat_ws('|', l."cityId", l."serviceAreaId", l."indexMode"::text, COALESCE(l."canonicalUrl", ''), COALESCE(l."contentScore"::text, ''), COALESCE(l."uniquenessScore"::text, '')) AS metadata_material,
        'PROGRAMMATIC_LANDING' AS proposed_content_family,
        'cityServiceLandingId' AS target_kind,
        (l."isActive" AND l."indexMode" = 'INDEX'::"IndexMode") AS public_candidate,
        (l."isActive" AND l."indexMode" <> 'INDEX'::"IndexMode") AS draft_candidate,
        (NOT l."isActive") AS archived_candidate,
        EXISTS (SELECT 1 FROM "EditorialTargetLink" etl WHERE etl."cityServiceLandingId" = l.id) AS existing_target_link,
        EXISTS (SELECT 1 FROM "CityServiceLanding" other WHERE other.id <> l.id AND other."cityId" = l."cityId" AND other.slug = l.slug) AS duplicate_target_detected,
        (c.id IS NULL OR s.id IS NULL) AS orphan_detected,
        false AS family_mismatch_detected,
        false AS missing_required_source,
        true AS source_requirements_satisfied,
        l."contentScore" AS content_score,
        l."uniquenessScore" AS uniqueness_score,
        false AS author_present,
        'SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL' AS proposed_actor_resolution,
        false AS ai_draft_candidate
      FROM "CityServiceLanding" l
      LEFT JOIN "City" c ON c.id = l."cityId"
      LEFT JOIN "ServiceArea" s ON s.id = l."serviceAreaId"
      UNION ALL
      SELECT
        'ServiceArea', s.id, s."updatedAt",
        CASE WHEN s."isPublished" THEN 'PUBLIC' ELSE 'DRAFT' END,
        concat_ws('|', s.slug, s.title, s."shortDescription", s."longDescription", s."seoTitle", s."seoDescription"),
        concat_ws('|', s."isPublished"::text, s."cityTargetingEnabled"::text, s."order"::text),
        'SERVICE_AREA', 'serviceAreaId',
        s."isPublished", NOT s."isPublished", false,
        EXISTS (SELECT 1 FROM "EditorialTargetLink" etl WHERE etl."serviceAreaId" = s.id),
        EXISTS (SELECT 1 FROM "ServiceArea" other WHERE other.id <> s.id AND other.slug = s.slug),
        false, false, false, true, NULL::integer, NULL::integer, false, 'SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL', false
      FROM "ServiceArea" s
      UNION ALL
      SELECT
        'Article', a.id, a."updatedAt",
        CASE WHEN a."isPublished" THEN 'PUBLIC' ELSE 'DRAFT' END,
        concat_ws('|', a.slug, a.title, a.excerpt, a.content, a.category, COALESCE(a."seoTitle", ''), COALESCE(a."seoDescription", '')),
        concat_ws('|', a."isPublished"::text, COALESCE(a."publishedAt"::text, ''), COALESCE(a."authorId", '')),
        'ARTICLE', 'articleId',
        a."isPublished", NOT a."isPublished", false,
        EXISTS (SELECT 1 FROM "EditorialTargetLink" etl WHERE etl."articleId" = a.id),
        EXISTS (SELECT 1 FROM "Article" other WHERE other.id <> a.id AND other.slug = a.slug),
        (a."authorId" IS NOT NULL AND u.id IS NULL), false, false, true, NULL::integer, NULL::integer, a."authorId" IS NOT NULL, CASE WHEN a."authorId" IS NOT NULL THEN 'USE_EXISTING_ACTIVE_AUTHOR' ELSE 'REQUIRE_MANUAL_ACTOR_SELECTION' END, false
      FROM "Article" a
      LEFT JOIN "User" u ON u.id = a."authorId"
      UNION ALL
      SELECT
        'FAQ', f.id, f."updatedAt",
        CASE WHEN f."isPublished" THEN 'PUBLIC' ELSE 'DRAFT' END,
        concat_ws('|', f.question, f.answer, f.category),
        concat_ws('|', COALESCE(f."serviceAreaId", ''), f."isPublished"::text, f."order"::text),
        'FAQ', 'faqId',
        f."isPublished", NOT f."isPublished", false,
        EXISTS (SELECT 1 FROM "EditorialTargetLink" etl WHERE etl."faqId" = f.id),
        EXISTS (SELECT 1 FROM "FAQ" other WHERE other.id <> f.id AND other.question = f.question),
        (f."serviceAreaId" IS NOT NULL AND s.id IS NULL), false, false, true, NULL::integer, NULL::integer, false, 'SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL', false
      FROM "FAQ" f
      LEFT JOIN "ServiceArea" s ON s.id = f."serviceAreaId"
      UNION ALL
      SELECT
        'GlossaryTerm', g.id, g."updatedAt",
        CASE WHEN g."isPublished" THEN 'PUBLIC' ELSE 'DRAFT' END,
        concat_ws('|', g.slug, g.term, g.definition, COALESCE(g.content, ''), COALESCE(g."seoTitle", ''), COALESCE(g."seoDescription", '')),
        concat_ws('|', g."isPublished"::text),
        'GLOSSARY_TERM', 'glossaryTermId',
        g."isPublished", NOT g."isPublished", false,
        EXISTS (SELECT 1 FROM "EditorialTargetLink" etl WHERE etl."glossaryTermId" = g.id),
        EXISTS (SELECT 1 FROM "GlossaryTerm" other WHERE other.id <> g.id AND other.slug = g.slug),
        false, false, false, true, NULL::integer, NULL::integer, false, 'SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL', false
      FROM "GlossaryTerm" g
      UNION ALL
      SELECT
        'KnowledgeDocument', k.id, k."updatedAt",
        CASE WHEN k."deletedAt" IS NOT NULL THEN 'ARCHIVED' WHEN k."isPublished" THEN 'PUBLIC' ELSE 'DRAFT' END,
        concat_ws('|', k.slug, k.title, COALESCE(k.summary, ''), k.content),
        concat_ws('|', k."sourceType"::text, COALESCE(k."sourceName", ''), COALESCE(k."sourceUrl", ''), COALESCE(k."sourceDate"::text, ''), COALESCE(k.authority, ''), COALESCE(k."categoryId", '')),
        CASE
          WHEN k."sourceType" = 'PETITION'::"KnowledgeSourceType" THEN 'PETITION_TEMPLATE'
          WHEN k."sourceType" = 'TEMPLATE'::"KnowledgeSourceType" THEN 'DOCUMENT_TEMPLATE'
          WHEN k."sourceType" IN ('SUPREME_COURT'::"KnowledgeSourceType", 'COUNCIL_OF_STATE'::"KnowledgeSourceType", 'CONSTITUTIONAL_COURT'::"KnowledgeSourceType", 'ECHR'::"KnowledgeSourceType") THEN 'COURT_DECISION'
          WHEN k."sourceType" = 'NOTE'::"KnowledgeSourceType" THEN 'INTERNAL_NOTE'
          ELSE 'KNOWLEDGE_DOCUMENT'
        END,
        'knowledgeDocumentId',
        (k."isPublished" AND k."deletedAt" IS NULL), (NOT k."isPublished" AND k."deletedAt" IS NULL), (k."deletedAt" IS NOT NULL),
        EXISTS (SELECT 1 FROM "EditorialTargetLink" etl WHERE etl."knowledgeDocumentId" = k.id),
        EXISTS (SELECT 1 FROM "KnowledgeDocument" other WHERE other.id <> k.id AND other.slug = k.slug),
        (k."categoryId" IS NOT NULL AND kc.id IS NULL),
        false,
        CASE
          WHEN k."sourceType" IN ('SUPREME_COURT'::"KnowledgeSourceType", 'COUNCIL_OF_STATE'::"KnowledgeSourceType", 'CONSTITUTIONAL_COURT'::"KnowledgeSourceType", 'ECHR'::"KnowledgeSourceType")
            THEN (COALESCE(k.authority, '') = '' OR COALESCE(k."sourceName", '') = '' OR COALESCE(k."sourceUrl", '') = '' OR k."sourceDate" IS NULL)
          WHEN k."sourceType" <> 'NOTE'::"KnowledgeSourceType"
            THEN (COALESCE(k."sourceName", '') = '' AND COALESCE(k."sourceUrl", '') = '')
          ELSE false
        END,
        CASE
          WHEN k."sourceType" IN ('SUPREME_COURT'::"KnowledgeSourceType", 'COUNCIL_OF_STATE'::"KnowledgeSourceType", 'CONSTITUTIONAL_COURT'::"KnowledgeSourceType", 'ECHR'::"KnowledgeSourceType")
            THEN NOT (COALESCE(k.authority, '') = '' OR COALESCE(k."sourceName", '') = '' OR COALESCE(k."sourceUrl", '') = '' OR k."sourceDate" IS NULL)
          WHEN k."sourceType" <> 'NOTE'::"KnowledgeSourceType"
            THEN NOT (COALESCE(k."sourceName", '') = '' AND COALESCE(k."sourceUrl", '') = '')
          ELSE true
        END,
        NULL::integer, NULL::integer, k."createdById" IS NOT NULL,
        CASE WHEN k."createdById" IS NOT NULL THEN 'USE_EXISTING_ACTIVE_AUTHOR' ELSE 'SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL' END,
        false
      FROM "KnowledgeDocument" k
      LEFT JOIN "KnowledgeCategory" kc ON kc.id = k."categoryId"
    ) all_sources
  `);
  return rows.map((row) => ({
    sourceModel: row.source_model,
    rawPrimaryKey: row.raw_primary_key,
    updatedAt: row.updated_at,
    normalizedStatus: row.normalized_status,
    contentFingerprintMaterial: row.content_material,
    sourceMetadataFingerprintMaterial: row.metadata_material,
    proposedContentFamily: row.proposed_content_family,
    targetKind: row.target_kind,
    publicCandidate: row.public_candidate,
    draftCandidate: row.draft_candidate,
    archivedCandidate: row.archived_candidate,
    existingTargetLink: row.existing_target_link,
    duplicateTargetDetected: row.duplicate_target_detected,
    orphanDetected: row.orphan_detected,
    familyMismatchDetected: row.family_mismatch_detected,
    missingRequiredSource: row.missing_required_source,
    sourceRequirementsSatisfied: row.source_requirements_satisfied,
    contentScore: row.content_score,
    uniquenessScore: row.uniqueness_score,
    authorPresent: row.author_present,
    proposedActorResolution: row.proposed_actor_resolution,
    aiDraftCandidate: row.ai_draft_candidate
  }));
}

async function readPostgresMajor(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

async function readSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<Array<{
    applied_migrations: bigint;
    failed_migrations: bigint;
    editorial_tables: bigint;
    editorial_rows: bigint;
    users: bigint;
    super_admins: bigint;
    audit_logs: bigint;
    city_service_landing_rows: bigint;
    service_area_rows: bigint;
    article_rows: bigint;
    faq_rows: bigint;
    glossary_term_rows: bigint;
    knowledge_document_rows: bigint;
    content_draft_rows: bigint;
    public_candidates: bigint;
    legacy_aggregate_fingerprint: string;
    sitemap_candidates: bigint;
    table_privilege_fingerprint: string;
    sequence_privilege_fingerprint: string;
    rls_policy_fingerprint: string;
    default_acl_fingerprint: string;
    default_acl_out_of_scope_warnings: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations") AS applied_migrations,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')) AS editorial_tables,
      (
        SELECT
          (SELECT COUNT(*) FROM "EditorialItem") +
          (SELECT COUNT(*) FROM "EditorialRevision") +
          (SELECT COUNT(*) FROM "EditorialApproval") +
          (SELECT COUNT(*) FROM "EditorialPublication") +
          (SELECT COUNT(*) FROM "EditorialTargetLink")
      ) AS editorial_rows,
      (SELECT COUNT(*) FROM "User") AS users,
      (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role") AS super_admins,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_logs,
      (SELECT COUNT(*) FROM "CityServiceLanding") AS city_service_landing_rows,
      (SELECT COUNT(*) FROM "ServiceArea") AS service_area_rows,
      (SELECT COUNT(*) FROM "Article") AS article_rows,
      (SELECT COUNT(*) FROM "FAQ") AS faq_rows,
      (SELECT COUNT(*) FROM "GlossaryTerm") AS glossary_term_rows,
      (SELECT COUNT(*) FROM "KnowledgeDocument") AS knowledge_document_rows,
      (SELECT COUNT(*) FROM "ContentDraft") AS content_draft_rows,
      (
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "FAQ" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "KnowledgeDocument" WHERE "isPublished" AND "deletedAt" IS NULL)
      ) AS public_candidates,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'landing' AS kind, id, slug || ':' || "isActive"::text || ':' || "indexMode"::text AS marker FROM "CityServiceLanding"
          UNION ALL SELECT 'service', id, slug || ':' || "isPublished"::text FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug || ':' || "isPublished"::text || ':' || COALESCE("authorId", '') FROM "Article"
          UNION ALL SELECT 'faq', id, "isPublished"::text || ':' || COALESCE("serviceAreaId", '') FROM "FAQ"
          UNION ALL SELECT 'glossary', id, slug || ':' || "isPublished"::text FROM "GlossaryTerm"
          UNION ALL SELECT 'knowledge', id, slug || ':' || "isPublished"::text || ':' || "sourceType"::text || ':' || COALESCE("deletedAt"::text, '') FROM "KnowledgeDocument"
        ) critical
      ) AS legacy_aggregate_fingerprint,
      (
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60)
      ) AS sitemap_candidates,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
      ) AS table_privilege_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'S'
      ) AS sequence_privilege_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (
          SELECT schemaname, tablename, COUNT(*) AS policy_count
          FROM pg_policies
          GROUP BY schemaname, tablename
        ) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ) AS rls_policy_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(defaclobjtype::text || ':' || COALESCE(defaclacl::text, ''), '|' ORDER BY oid), ''))
        FROM pg_default_acl
      ) AS default_acl_fingerprint,
      (
        WITH current_owner(role_oid) AS (
          SELECT current_user::regrole::oid
        )
        SELECT COUNT(*)
        FROM pg_default_acl d
        JOIN LATERAL aclexplode(d.defaclacl) acl ON true
        JOIN pg_roles r ON r.oid = acl.grantee
        WHERE r.rolname IN ('anon', 'authenticated')
          AND NOT (
            d.defaclrole = (SELECT role_oid FROM current_owner)
            AND (
              d.defaclnamespace = 'public'::regnamespace
              OR (d.defaclnamespace = 0::oid AND d.defaclobjtype = 'f')
            )
          )
      ) AS default_acl_out_of_scope_warnings
  `);
  const row = rows[0];
  assert.ok(row, "staging_snapshot_missing");
  const appliedMigrations = Number(row.applied_migrations);
  return {
    appliedMigrations,
    failedMigrations: Number(row.failed_migrations),
    pendingMigrations: localPostgresMigrations() - appliedMigrations,
    editorialTables: Number(row.editorial_tables),
    editorialRows: Number(row.editorial_rows),
    users: Number(row.users),
    superAdmins: Number(row.super_admins),
    auditLogs: Number(row.audit_logs),
    legacyRows: {
      CityServiceLanding: Number(row.city_service_landing_rows),
      ServiceArea: Number(row.service_area_rows),
      Article: Number(row.article_rows),
      FAQ: Number(row.faq_rows),
      GlossaryTerm: Number(row.glossary_term_rows),
      KnowledgeDocument: Number(row.knowledge_document_rows),
      ContentDraft: Number(row.content_draft_rows)
    },
    publicCandidates: Number(row.public_candidates),
    legacyAggregateFingerprint: row.legacy_aggregate_fingerprint,
    sitemapCandidates: Number(row.sitemap_candidates),
    tablePrivilegeFingerprint: row.table_privilege_fingerprint,
    sequencePrivilegeFingerprint: row.sequence_privilege_fingerprint,
    rlsPolicyFingerprint: row.rls_policy_fingerprint,
    defaultAclFingerprint: row.default_acl_fingerprint,
    defaultAclOutOfScopeWarnings: Number(row.default_acl_out_of_scope_warnings)
  };
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...fileEnv, ...process.env };
  assert.equal(env.EDITORIAL_STAGING_BACKFILL_MANIFEST_APPROVED, "true", "editorial_staging_backfill_manifest_approval_required");
  for (const forbidden of WRITE_APPROVAL_FLAGS) assert.notEqual(env[forbidden], "true", `${forbidden.toLowerCase()}_forbidden`);
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) {
    assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);
  }
  assertEnv(env);
  assert.equal(env.APP_ENV, "staging", "staging_app_env_required");
  assert.equal(env.STAGING_EXPECTED_PROVIDER, "supabase", "staging_supabase_provider_required");
  assert.equal(env.PRESENTATION_MODE, "false", "presentation_mode_must_be_disabled");
  const databaseUrl = parsePostgresUrl(env.DATABASE_URL);
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const expectedRef = env.STAGING_EXPECTED_PROJECT_REF.toLowerCase();
  assert.equal(fingerprint(expectedRef), EXPECTED_PROJECT_FINGERPRINT, "staging_project_fingerprint_mismatch");
  assert.ok(isSupabase(databaseUrl) && isSupabase(directUrl), "staging_supabase_url_required");
  assert.ok(hasProjectRef(databaseUrl, expectedRef) && hasProjectRef(directUrl, expectedRef), "staging_project_ref_mismatch");
  assert.equal(databaseName(databaseUrl), env.STAGING_EXPECTED_DATABASE, "staging_database_name_mismatch");
  assert.equal(databaseName(directUrl), env.STAGING_EXPECTED_DATABASE, "staging_direct_database_name_mismatch");
  assert.ok(hostMatches(databaseUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_database_host_mismatch");
  assert.ok(hostMatches(directUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_direct_host_mismatch");
  assert.equal(hasProductionSignal(databaseUrl, expectedRef) || hasProductionSignal(directUrl, expectedRef), false, "production_signal_rejected");
  return env;
}

function assertEnv(env: Record<string, string | undefined>): asserts env is Env {
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) {
    assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);
  }
}

function safeSummary(result: AnalysisResult) {
  return {
    targetIdentity: "matched",
    environment: "staging",
    projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
    postgresMajorVersion: 17,
    appliedMigrations: result.before.appliedMigrations,
    failedMigrations: result.before.failedMigrations,
    pendingMigrations: result.before.pendingMigrations,
    editorialTables: result.before.editorialTables,
    editorialRows: result.before.editorialRows,
    publicLegacyCandidates: result.before.publicCandidates,
    modelPublicCounts: result.modelPublicCounts,
    manifestEntries: result.summary.totalManifestEntries,
    safeCreateCandidates: result.summary.safeCreateCandidates,
    reapprovalRequired: result.summary.reapprovalRequired,
    manualReview: result.summary.manualReview,
    duplicateBlocker: result.summary.duplicateBlockers,
    orphanBlocker: result.summary.orphanBlockers,
    familyMismatchBlocker: result.summary.familyMismatchBlockers,
    missingSourceBlocker: result.summary.missingSourceBlockers,
    privateInternalNotes: result.summary.privateInternalNotes,
    batchCount: result.batchCount,
    manifestDeterministic: "yes",
    sourceSnapshotFingerprint: result.sourceSnapshotFingerprint,
    manifestChecksum: result.manifestChecksum,
    manifestByteSize: result.manifestByteSize,
    manifestPath: "var/editorial-backfill-manifest-v1.json",
    metadataImmutable: JSON.stringify(result.before) === JSON.stringify(result.after),
    defaultAclOutOfScopeWarnings: result.before.defaultAclOutOfScopeWarnings,
    realStagingWrites: 0
  };
}

function forbiddenStagingValues(rows: readonly EditorialBackfillSourceRow[]) {
  const values = new Set<string>();
  for (const row of rows) {
    values.add(row.rawPrimaryKey);
    for (const material of [row.contentFingerprintMaterial, row.sourceMetadataFingerprintMaterial]) {
      const normalized = material.trim();
      if (normalized.length >= 24) values.add(normalized);
    }
  }
  return [...values];
}

function parseEnvFile(source: string) {
  const result: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[key] = value;
  }
  return result;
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
  let normalizedContract = contract.toLowerCase().replace(/\.$/, "");
  normalizedContract = normalizedContract.replaceAll("{project_ref}", projectRef).replaceAll("<project_ref>", projectRef);
  if (normalizedContract.startsWith("*.")) normalizedContract = normalizedContract.slice(2);
  return normalizedHost === normalizedContract || normalizedHost.endsWith(`.${normalizedContract}`);
}

function hasProductionSignal(url: URL, expectedRef: string) {
  const scrubbed = [url.hostname, decodeURIComponent(url.username), databaseName(url)].join(" ").toLowerCase().replaceAll(expectedRef, "");
  return /(^|[._\-\s])(prod|production|live)([._\-\s]|$)/.test(scrubbed);
}

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

function withReadOnlyOptions(value: string) {
  const url = parsePostgresUrl(value);
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=5000");
  return url.toString();
}

function localPostgresMigrations() {
  return readdirSync("prisma/postgresql/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(`prisma/postgresql/migrations/${entry.name}/migration.sql`)).length;
}

function runNpx(args: string[], env: Record<string, string | undefined>, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env,
    secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_PROJECT_REF]
  });
}

function runSqliteGenerate() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite_prisma_generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined },
    secrets: []
  });
}

function runCommand(command: string, args: string[], options: { label: string; env: Record<string, string | undefined>; secrets: readonly (string | undefined)[] }): CommandResult {
  const childEnv = { ...process.env };
  for (const [key, value] of Object.entries(options.env)) {
    if (value === undefined) delete childEnv[key];
    else childEnv[key] = value;
  }
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: childEnv,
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
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  return clean
    .replace(/connection to server at "[^"]+" \([^)]+\)/gi, "connection to server at [redacted]")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message, []) : "staging_editorial_backfill_manifest_failed");
  process.exitCode = 1;
});
