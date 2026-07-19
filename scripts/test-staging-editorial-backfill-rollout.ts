import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";
import type { EditorialBackfillManifest } from "../lib/editorial/backfill-manifest";

const ENV_PATH = ".env.staging.local";
const STATE_DIR = path.join(process.cwd(), "var", "editorial-staging-backfill-rollout");
const MANIFEST_PATH = path.join(process.cwd(), "var", "editorial-backfill-manifest-v1.json");
const MANIFEST_CHECKSUM_PATH = path.join(process.cwd(), "var", "editorial-backfill-manifest-v1.sha256");
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const EXPECTED_MANIFEST_CHECKSUM = "15d4c8253dc148172b90af770c9eeb3d853ba665d83c9ea2d43d805490ed0120";
const EXPECTED_MANIFEST_BYTES = 92406;
const EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT = "d91131efd0141f44f60522c59eb9f661ee92fce7318d93333824ffd473285c5d";
const DISPOSABLE = {
  image: "pgvector/pgvector:pg17",
  dbUser: "editorial_backfill_rollout_user",
  dbPassword: "editorial_backfill_rollout_password_2026",
  dbName: "rasit_editorial_backfill_rollout",
  restoreDbName: "rasit_editorial_backfill_rollout_restore",
  startPort: 55890,
  endPort: 55950
} as const;
const FORBIDDEN_APPROVAL_FLAGS = [
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_LEGACY_CONTENT_UPDATE_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_STAGING_SECURITY_HARDENING_APPROVED",
  "EDITORIAL_PRODUCTION_BACKFILL_APPROVED",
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
type CommandResult = { stdout: string; stderr: string; status: number | null };
type PrismaSql = { sql: typeof Prisma.sql; TransactionIsolationLevel: typeof Prisma.TransactionIsolationLevel };
type DumpInfo = { path: string; sha256: string; bytes: number; createdAt: string };
type EditorialTable = "EditorialItem" | "EditorialRevision" | "EditorialApproval" | "EditorialPublication" | "EditorialTargetLink";
type Snapshot = {
  migrations: number;
  failedMigrations: number;
  pendingMigrations: number;
  tableCount: number;
  enumCount: number;
  foreignKeyCount: number;
  indexCount: number;
  users: number;
  superAdmins: number;
  auditLogs: number;
  publicCandidates: number;
  sitemapCandidates: number;
  legacyRows: Record<string, number>;
  legacyFingerprint: string;
  legacyContentFingerprint: string;
  legacyScoreFingerprint: string;
  legacyAclFingerprint: string;
  legacyRlsFingerprint: string;
  defaultAclFingerprint: string;
  defaultAclWarnings: number;
  editorialRows: Record<EditorialTable, number>;
  editorialAclFingerprint: string;
  editorialRlsFingerprint: string;
};
type Counts = Awaited<ReturnType<typeof import("../lib/editorial/backfill-executor").readEditorialCounts>>;

async function main() {
  const env = loadAndValidateEnvironment();
  if (process.argv[2] === "worker") {
    await worker(env);
    return;
  }
  parent(env);
}

function parent(env: Env) {
  let generatedPostgresClient = false;
  try {
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    generatedPostgresClient = true;
    const result = runNpx(["tsx", "scripts/test-staging-editorial-backfill-rollout.ts", "worker"], env, "staging_editorial_backfill_rollout_worker");
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    assert.equal(result.status, 0, "staging_editorial_backfill_rollout_worker_failed");
  } finally {
    if (generatedPostgresClient) restoreSqliteClient();
  }
}

async function worker(env: Env) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const { executeEditorialBackfill, readEditorialBackfillSourceInventory } = await import("../lib/editorial/backfill-executor");
  const manifest = loadManifest();
  const prisma = new PrismaClient({ datasources: { db: { url: env.DIRECT_URL } } });
  let containerName = "";
  let success = false;
  let postDumpPath = "";
  try {
    assert.equal(await readPostgresMajor(prisma, Prisma), 17, "staging_postgres_major_mismatch");
    const before = await readSnapshot(prisma, Prisma);
    assertReadySnapshot(before);
    const rolloutMode = totalEditorialRows(before) === 0 ? "applied" : "already_applied";
    const inventory = await readEditorialBackfillSourceInventory(prisma, manifest);
    assert.equal(inventory.sourceSnapshotFingerprint, EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT, "staging_source_snapshot_mismatch");
    assert.equal(inventory.publicCandidates, 68, "staging_public_candidate_mismatch");

    const preDump = runPgDump(env, "pre-backfill");
    containerName = `rasit-editorial-backfill-rollout-${randomBytes(4).toString("hex")}`;
    const port = rolloutMode === "applied"
      ? await runDisposableAcceptance(containerName, preDump, manifest)
      : await runDisposableAlreadyAppliedAcceptance(containerName, preDump, manifest);

    const immediatelyBefore = await readSnapshot(prisma, Prisma);
    assert.deepEqual(immediatelyBefore, before, "staging_changed_before_backfill");
    const beforeBackfillAudit = before.auditLogs;
    process.env.EDITORIAL_STAGING_BACKFILL_APPROVED = "true";
    process.env.APP_ENV = "staging";
    const result = await executeEditorialBackfill(prisma, baseInput(manifest, "STAGING"));
    assert.equal(result.createdCount, rolloutMode === "applied" ? 68 : 0, "staging_created_count_mismatch");
    assert.equal(result.alreadyAppliedCount, rolloutMode === "applied" ? 0 : 68, "staging_already_applied_initial_mismatch");
    assertFinalCounts(result.finalCounts);
    const after = await readSnapshot(prisma, Prisma);
    if (rolloutMode === "applied") assertPostSnapshot(before, after, beforeBackfillAudit);
    else assert.deepEqual(after, before, "already_applied_changed_snapshot");

    const replay = await executeEditorialBackfill(prisma, baseInput(manifest, "STAGING"));
    assert.equal(replay.createdCount, 0, "staging_replay_created_mismatch");
    assert.equal(replay.alreadyAppliedCount, 68, "staging_replay_already_applied_mismatch");
    const afterReplay = await readSnapshot(prisma, Prisma);
    assert.deepEqual(afterReplay, after, "staging_replay_changed_snapshot");

    const postDump = runPgDump(env, "post-backfill");
    postDumpPath = postDump.path;
    await runPostBackfillRestore(containerName, port, postDump, manifest);

    console.log(JSON.stringify({
      status: "pass",
      target: "staging",
      fingerprint: "matched",
      postgresMajor: 17,
      manifest: {
        checksum: EXPECTED_MANIFEST_CHECKSUM,
        bytes: EXPECTED_MANIFEST_BYTES,
        sourceSnapshotFingerprint: EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT,
        entries: manifest.entries.length,
        batchSize: manifest.batchSize,
        batchCount: manifest.batchCount
      },
      preDump: safeDump(preDump),
      postDump: safeDump(postDump),
      rolloutMode,
      disposableAcceptance: "pass",
      batchResults: result.batches.map((batch) => ({
        batchNumber: batch.batchNumber,
        entryCount: batch.entryCount,
        createdCount: batch.createdCount,
        alreadyAppliedCount: batch.alreadyAppliedCount,
        blockedCount: batch.blockedCount,
        transactionCommitted: batch.transactionCommitted
      })),
      counts: result.finalCounts,
      replay: { created: replay.createdCount, alreadyApplied: replay.alreadyAppliedCount },
      auditIncrease: after.auditLogs - before.auditLogs,
      legacyImmutable: true,
      securityBaselinePreserved: true,
      defaultAclWarnings: after.defaultAclWarnings,
      postBackfillRestore: "pass",
      realStagingBackfillWrites: {
        editorialItems: rolloutMode === "applied" ? 68 : 0,
        editorialRevisions: rolloutMode === "applied" ? 68 : 0,
        editorialTargetLinks: rolloutMode === "applied" ? 68 : 0,
        auditLogs: rolloutMode === "applied" ? 68 : 0,
        approvals: 0,
        publications: 0
      }
    }, null, 2));
    success = true;
  } finally {
    delete process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
    await prisma.$disconnect();
    if (containerName) cleanupContainer(containerName);
    if (success && postDumpPath) safeRemove(postDumpPath);
  }
}

function baseInput(manifest: EditorialBackfillManifest, target: "DISPOSABLE" | "STAGING") {
  return {
    manifest,
    target,
    mode: "APPLY" as const,
    expectedManifestChecksum: EXPECTED_MANIFEST_CHECKSUM,
    expectedSourceSnapshotFingerprint: EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT
  };
}

function loadManifest() {
  assert.ok(existsSync(MANIFEST_PATH), "manifest_missing");
  assert.ok(existsSync(MANIFEST_CHECKSUM_PATH), "manifest_checksum_file_missing");
  assert.equal(statSync(MANIFEST_PATH).size, EXPECTED_MANIFEST_BYTES, "manifest_byte_size_mismatch");
  assert.equal(readFileSync(MANIFEST_CHECKSUM_PATH, "utf8").trim(), EXPECTED_MANIFEST_CHECKSUM, "manifest_checksum_file_mismatch");
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as EditorialBackfillManifest;
  assert.equal(manifest.manifestChecksum, EXPECTED_MANIFEST_CHECKSUM, "manifest_checksum_mismatch");
  assert.equal(manifest.sourceSnapshotFingerprint, EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT, "manifest_source_snapshot_mismatch");
  assert.equal(manifest.entries.length, 68, "manifest_entry_count_mismatch");
  assert.equal(manifest.batchSize, 10, "manifest_batch_size_mismatch");
  assert.equal(manifest.batchCount, 7, "manifest_batch_count_mismatch");
  assert.equal(manifest.summary.safeCreateCandidates, 68, "manifest_safe_create_mismatch");
  assert.equal(manifest.summary.approvalRecordsProposed, 0, "manifest_approval_proposed_mismatch");
  assert.equal(manifest.summary.publicationRecordsProposed, 0, "manifest_publication_proposed_mismatch");
  return manifest;
}

async function runDisposableAcceptance(containerName: string, dump: DumpInfo, manifest: EditorialBackfillManifest) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const { executeEditorialBackfill, readEditorialCounts } = await import("../lib/editorial/backfill-executor");
  const port = await chooseFreePort(DISPOSABLE.startPort, DISPOSABLE.endPort);
  startPostgres(containerName, port);
  await waitForPostgres(containerName);
  prepareDisposable(containerName, DISPOSABLE.dbName);
  restoreDump(containerName, DISPOSABLE.dbName, dump.path);
  const databaseUrl = disposableUrl(port, DISPOSABLE.dbName);
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const previousStagingApproval = process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
  try {
    const baseline = await readSnapshot(client, Prisma);
    assert.equal(totalEditorialRows(baseline), 0, "disposable_editorial_rows_not_empty");
    delete process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
    process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
    process.env.DATABASE_URL = databaseUrl;
    process.env.DIRECT_URL = databaseUrl;
    const result = await executeEditorialBackfill(client, baseInput(manifest, "DISPOSABLE"));
    assert.equal(result.createdCount, 68, "disposable_created_count_mismatch");
    assertFinalCounts(result.finalCounts);
    const replay = await executeEditorialBackfill(client, baseInput(manifest, "DISPOSABLE"));
    assert.equal(replay.createdCount, 0, "disposable_replay_created_mismatch");
    assert.equal(replay.alreadyAppliedCount, 68, "disposable_replay_already_applied_mismatch");
    assertFinalCounts(await readEditorialCounts(client));
  } finally {
    delete process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED;
    delete process.env.DATABASE_URL;
    delete process.env.DIRECT_URL;
    if (previousStagingApproval) process.env.EDITORIAL_STAGING_BACKFILL_APPROVED = previousStagingApproval;
    await client.$disconnect();
  }
  return port;
}

async function runDisposableAlreadyAppliedAcceptance(containerName: string, dump: DumpInfo, manifest: EditorialBackfillManifest) {
  const { PrismaClient } = await import("@prisma/client");
  const { executeEditorialBackfill, readEditorialCounts } = await import("../lib/editorial/backfill-executor");
  const port = await chooseFreePort(DISPOSABLE.startPort, DISPOSABLE.endPort);
  startPostgres(containerName, port);
  await waitForPostgres(containerName);
  prepareDisposable(containerName, DISPOSABLE.dbName);
  restoreDump(containerName, DISPOSABLE.dbName, dump.path);
  const databaseUrl = disposableUrl(port, DISPOSABLE.dbName);
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const previousStagingApproval = process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
  try {
    delete process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
    process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
    process.env.DATABASE_URL = databaseUrl;
    process.env.DIRECT_URL = databaseUrl;
    assertFinalCounts(await readEditorialCounts(client));
    const replay = await executeEditorialBackfill(client, baseInput(manifest, "DISPOSABLE"));
    assert.equal(replay.createdCount, 0, "disposable_existing_replay_created_mismatch");
    assert.equal(replay.alreadyAppliedCount, 68, "disposable_existing_replay_already_applied_mismatch");
  } finally {
    delete process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED;
    delete process.env.DATABASE_URL;
    delete process.env.DIRECT_URL;
    if (previousStagingApproval) process.env.EDITORIAL_STAGING_BACKFILL_APPROVED = previousStagingApproval;
    await client.$disconnect();
  }
  return port;
}

async function runPostBackfillRestore(containerName: string, port: number, dump: DumpInfo, manifest: EditorialBackfillManifest) {
  const { PrismaClient } = await import("@prisma/client");
  const { executeEditorialBackfill, readEditorialCounts } = await import("../lib/editorial/backfill-executor");
  prepareEmptyDatabase(containerName, DISPOSABLE.restoreDbName);
  restoreDump(containerName, DISPOSABLE.restoreDbName, dump.path, false);
  const databaseUrl = disposableUrl(port, DISPOSABLE.restoreDbName);
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const previousStagingApproval = process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
  try {
    delete process.env.EDITORIAL_STAGING_BACKFILL_APPROVED;
    process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
    process.env.DATABASE_URL = databaseUrl;
    process.env.DIRECT_URL = databaseUrl;
    assertFinalCounts(await readEditorialCounts(client));
    const replay = await executeEditorialBackfill(client, baseInput(manifest, "DISPOSABLE"));
    assert.equal(replay.createdCount, 0, "post_restore_replay_created_mismatch");
    assert.equal(replay.alreadyAppliedCount, 68, "post_restore_replay_already_applied_mismatch");
  } finally {
    delete process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED;
    delete process.env.DATABASE_URL;
    delete process.env.DIRECT_URL;
    if (previousStagingApproval) process.env.EDITORIAL_STAGING_BACKFILL_APPROVED = previousStagingApproval;
    await client.$disconnect();
  }
}

async function readSnapshot(prisma: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<Array<{
    migrations: bigint;
    failed_migrations: bigint;
    tables: bigint;
    enums: bigint;
    foreign_keys: bigint;
    indexes: bigint;
    users: bigint;
    super_admins: bigint;
    audit_logs: bigint;
    public_candidates: bigint;
    sitemap_candidates: bigint;
    city_service_landing_rows: bigint;
    service_area_rows: bigint;
    article_rows: bigint;
    faq_rows: bigint;
    glossary_term_rows: bigint;
    knowledge_document_rows: bigint;
    content_draft_rows: bigint;
    legacy_fingerprint: string;
    legacy_content_fingerprint: string;
    legacy_score_fingerprint: string;
    legacy_acl_fingerprint: string;
    legacy_rls_fingerprint: string;
    default_acl_fingerprint: string;
    default_acl_warnings: bigint;
    editorial_item_rows: bigint;
    editorial_revision_rows: bigint;
    editorial_approval_rows: bigint;
    editorial_publication_rows: bigint;
    editorial_target_link_rows: bigint;
    editorial_acl_fingerprint: string;
    editorial_rls_fingerprint: string;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations") AS migrations,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS tables,
      (SELECT COUNT(*) FROM pg_type WHERE typcategory = 'E' AND typnamespace = 'public'::regnamespace) AS enums,
      (SELECT COUNT(*) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace) AS foreign_keys,
      (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public') AS indexes,
      (SELECT COUNT(*) FROM "User") AS users,
      (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role") AS super_admins,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_logs,
      (
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "FAQ" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "KnowledgeDocument" WHERE "isPublished" AND "deletedAt" IS NULL)
      ) AS public_candidates,
      (
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60)
      ) AS sitemap_candidates,
      (SELECT COUNT(*) FROM "CityServiceLanding") AS city_service_landing_rows,
      (SELECT COUNT(*) FROM "ServiceArea") AS service_area_rows,
      (SELECT COUNT(*) FROM "Article") AS article_rows,
      (SELECT COUNT(*) FROM "FAQ") AS faq_rows,
      (SELECT COUNT(*) FROM "GlossaryTerm") AS glossary_term_rows,
      (SELECT COUNT(*) FROM "KnowledgeDocument") AS knowledge_document_rows,
      (SELECT COUNT(*) FROM "ContentDraft") AS content_draft_rows,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'landing' AS kind, id, slug || ':' || "isActive"::text || ':' || "indexMode"::text AS marker FROM "CityServiceLanding"
          UNION ALL SELECT 'service', id, slug || ':' || "isPublished"::text FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug || ':' || "isPublished"::text || ':' || COALESCE("publishedAt"::text, '') || ':' || COALESCE("authorId", '') FROM "Article"
          UNION ALL SELECT 'faq', id, "isPublished"::text || ':' || COALESCE("serviceAreaId", '') FROM "FAQ"
          UNION ALL SELECT 'glossary', id, slug || ':' || "isPublished"::text FROM "GlossaryTerm"
          UNION ALL SELECT 'knowledge', id, slug || ':' || "isPublished"::text || ':' || "sourceType"::text || ':' || COALESCE("deletedAt"::text, '') FROM "KnowledgeDocument"
        ) critical
      ) AS legacy_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'landing' AS kind, id, md5(slug || COALESCE("customTitle", '') || COALESCE("customDescription", '') || COALESCE("customIntro", '') || COALESCE("aiAnswerBlock", '') || COALESCE("localProcessNotes", '') || COALESCE("localDocumentNotes", '')) AS marker FROM "CityServiceLanding"
          UNION ALL SELECT 'service', id, md5(slug || title || "shortDescription" || "longDescription" || COALESCE("seoTitle", '') || COALESCE("seoDescription", '')) FROM "ServiceArea"
          UNION ALL SELECT 'article', id, md5(slug || title || excerpt || content || category || COALESCE("seoTitle", '') || COALESCE("seoDescription", '')) FROM "Article"
          UNION ALL SELECT 'faq', id, md5(question || answer || category) FROM "FAQ"
          UNION ALL SELECT 'glossary', id, md5(slug || term || definition || COALESCE(content, '') || COALESCE("seoTitle", '') || COALESCE("seoDescription", '')) FROM "GlossaryTerm"
          UNION ALL SELECT 'knowledge', id, md5(slug || title || COALESCE(summary, '') || content) FROM "KnowledgeDocument"
        ) content
      ) AS legacy_content_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(id || ':' || COALESCE("contentScore"::text, '') || ':' || COALESCE("uniquenessScore"::text, ''), '|' ORDER BY id), ''))
        FROM "CityServiceLanding"
      ) AS legacy_score_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname NOT IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ) AS legacy_acl_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (SELECT schemaname, tablename, COUNT(*) AS policy_count FROM pg_policies GROUP BY schemaname, tablename) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public' AND c.relname NOT IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ) AS legacy_rls_fingerprint,
      (SELECT md5(COALESCE(string_agg(defaclobjtype::text || ':' || COALESCE(defaclacl::text, ''), '|' ORDER BY oid), '')) FROM pg_default_acl) AS default_acl_fingerprint,
      (
        WITH current_owner(role_oid) AS (SELECT current_user::regrole::oid)
        SELECT COUNT(*)
        FROM pg_default_acl d
        JOIN LATERAL aclexplode(d.defaclacl) acl ON true
        JOIN pg_roles r ON r.oid = acl.grantee
        WHERE r.rolname IN ('anon', 'authenticated')
          AND NOT (
            d.defaclrole = (SELECT role_oid FROM current_owner)
            AND (d.defaclnamespace = 'public'::regnamespace OR (d.defaclnamespace = 0::oid AND d.defaclobjtype = 'f'))
          )
      ) AS default_acl_warnings,
      (SELECT COUNT(*) FROM "EditorialItem") AS editorial_item_rows,
      (SELECT COUNT(*) FROM "EditorialRevision") AS editorial_revision_rows,
      (SELECT COUNT(*) FROM "EditorialApproval") AS editorial_approval_rows,
      (SELECT COUNT(*) FROM "EditorialPublication") AS editorial_publication_rows,
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS editorial_target_link_rows,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ) AS editorial_acl_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (SELECT schemaname, tablename, COUNT(*) AS policy_count FROM pg_policies GROUP BY schemaname, tablename) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ) AS editorial_rls_fingerprint
  `);
  const row = rows[0];
  assert.ok(row, "snapshot_missing");
  return {
    migrations: Number(row.migrations),
    failedMigrations: Number(row.failed_migrations),
    pendingMigrations: localPostgresMigrations() - Number(row.migrations),
    tableCount: Number(row.tables),
    enumCount: Number(row.enums),
    foreignKeyCount: Number(row.foreign_keys),
    indexCount: Number(row.indexes),
    users: Number(row.users),
    superAdmins: Number(row.super_admins),
    auditLogs: Number(row.audit_logs),
    publicCandidates: Number(row.public_candidates),
    sitemapCandidates: Number(row.sitemap_candidates),
    legacyRows: {
      CityServiceLanding: Number(row.city_service_landing_rows),
      ServiceArea: Number(row.service_area_rows),
      Article: Number(row.article_rows),
      FAQ: Number(row.faq_rows),
      GlossaryTerm: Number(row.glossary_term_rows),
      KnowledgeDocument: Number(row.knowledge_document_rows),
      ContentDraft: Number(row.content_draft_rows)
    },
    legacyFingerprint: row.legacy_fingerprint,
    legacyContentFingerprint: row.legacy_content_fingerprint,
    legacyScoreFingerprint: row.legacy_score_fingerprint,
    legacyAclFingerprint: row.legacy_acl_fingerprint,
    legacyRlsFingerprint: row.legacy_rls_fingerprint,
    defaultAclFingerprint: row.default_acl_fingerprint,
    defaultAclWarnings: Number(row.default_acl_warnings),
    editorialRows: {
      EditorialItem: Number(row.editorial_item_rows),
      EditorialRevision: Number(row.editorial_revision_rows),
      EditorialApproval: Number(row.editorial_approval_rows),
      EditorialPublication: Number(row.editorial_publication_rows),
      EditorialTargetLink: Number(row.editorial_target_link_rows)
    },
    editorialAclFingerprint: row.editorial_acl_fingerprint,
    editorialRlsFingerprint: row.editorial_rls_fingerprint
  };
}

function assertReadySnapshot(snapshot: Snapshot) {
  assert.equal(snapshot.migrations, 6, "staging_applied_migration_count_mismatch");
  assert.equal(snapshot.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(snapshot.pendingMigrations, 0, "staging_pending_migration_detected");
  assert.equal(snapshot.publicCandidates, 68, "staging_public_candidate_count_mismatch");
  assert.equal(snapshot.defaultAclWarnings, 96, "staging_default_acl_warning_count_mismatch");
  if (totalEditorialRows(snapshot) === 0) return;
  assert.equal(snapshot.editorialRows.EditorialItem, 68, "staging_editorial_item_existing_mismatch");
  assert.equal(snapshot.editorialRows.EditorialRevision, 68, "staging_editorial_revision_existing_mismatch");
  assert.equal(snapshot.editorialRows.EditorialTargetLink, 68, "staging_editorial_target_existing_mismatch");
  assert.equal(snapshot.editorialRows.EditorialApproval, 0, "staging_editorial_approval_not_empty");
  assert.equal(snapshot.editorialRows.EditorialPublication, 0, "staging_editorial_publication_not_empty");
}

function assertPostSnapshot(before: Snapshot, after: Snapshot, beforeBackfillAudit: number) {
  assert.equal(after.migrations, before.migrations, "migration_count_changed");
  assert.equal(after.failedMigrations, 0, "failed_migration_changed");
  assert.equal(after.pendingMigrations, 0, "pending_migration_changed");
  assert.deepEqual(after.legacyRows, before.legacyRows, "legacy_row_counts_changed");
  assert.equal(after.legacyFingerprint, before.legacyFingerprint, "legacy_fingerprint_changed");
  assert.equal(after.legacyContentFingerprint, before.legacyContentFingerprint, "legacy_content_changed");
  assert.equal(after.legacyScoreFingerprint, before.legacyScoreFingerprint, "legacy_score_changed");
  assert.equal(after.legacyAclFingerprint, before.legacyAclFingerprint, "legacy_acl_changed");
  assert.equal(after.legacyRlsFingerprint, before.legacyRlsFingerprint, "legacy_rls_changed");
  assert.equal(after.defaultAclFingerprint, before.defaultAclFingerprint, "default_acl_changed");
  assert.equal(after.defaultAclWarnings, before.defaultAclWarnings, "default_acl_warning_count_changed");
  assert.equal(after.sitemapCandidates, before.sitemapCandidates, "sitemap_baseline_changed");
  assert.equal(after.publicCandidates, before.publicCandidates, "public_candidate_count_changed");
  assert.equal(after.users, before.users, "user_count_changed");
  assert.equal(after.superAdmins, before.superAdmins, "super_admin_count_changed");
  assert.equal(after.auditLogs, beforeBackfillAudit + 68, "audit_log_delta_mismatch");
  assert.equal(after.editorialRows.EditorialItem, 68, "editorial_item_count_mismatch");
  assert.equal(after.editorialRows.EditorialRevision, 68, "editorial_revision_count_mismatch");
  assert.equal(after.editorialRows.EditorialTargetLink, 68, "editorial_target_count_mismatch");
  assert.equal(after.editorialRows.EditorialApproval, 0, "editorial_approval_count_mismatch");
  assert.equal(after.editorialRows.EditorialPublication, 0, "editorial_publication_count_mismatch");
  assert.equal(after.editorialAclFingerprint, before.editorialAclFingerprint, "editorial_acl_changed");
  assert.equal(after.editorialRlsFingerprint, before.editorialRlsFingerprint, "editorial_rls_changed");
}

function assertFinalCounts(counts: Counts) {
  assert.equal(counts.editorialItems, 68, "item_count_mismatch");
  assert.equal(counts.editorialRevisions, 68, "revision_count_mismatch");
  assert.equal(counts.editorialTargetLinks, 68, "target_link_count_mismatch");
  assert.equal(counts.editorialApprovals, 0, "approval_count_mismatch");
  assert.equal(counts.editorialPublications, 0, "publication_count_mismatch");
  assert.equal(counts.backfillAuditEvents, 68, "audit_count_mismatch");
  assert.equal(counts.statusDistribution.IN_REVIEW, 68, "status_distribution_mismatch");
  assert.equal(counts.revisionSourceDistribution.IMPORT, 68, "revision_source_distribution_mismatch");
  assert.equal(counts.familyDistribution.PROGRAMMATIC_LANDING, 3, "programmatic_family_mismatch");
  assert.equal(counts.familyDistribution.SERVICE_AREA, 52, "service_family_mismatch");
  assert.equal(counts.familyDistribution.ARTICLE, 3, "article_family_mismatch");
  assert.equal(counts.familyDistribution.FAQ, 4, "faq_family_mismatch");
  assert.equal(counts.familyDistribution.GLOSSARY_TERM, 6, "glossary_family_mismatch");
}

function totalEditorialRows(snapshot: Snapshot) {
  return Object.values(snapshot.editorialRows).reduce((sum, value) => sum + value, 0);
}

async function readPostgresMajor(prisma: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

function runPgDump(env: Env, label: "pre-backfill" | "post-backfill"): DumpInfo {
  mkdirSync(STATE_DIR, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "");
  const dumpPath = path.join(STATE_DIR, `${timestamp}-${label}.dump`);
  const pgpassPath = path.join(STATE_DIR, `${timestamp}-${label}.pgpass`);
  const dockerEnvPath = path.join(STATE_DIR, `${timestamp}-${label}.docker-env`);
  const parsed = new URL(env.DIRECT_URL);
  const password = decodeURIComponent(parsed.password);
  const user = decodeURIComponent(parsed.username);
  const database = parsed.pathname.replace(/^\//, "");
  writeFileSync(pgpassPath, `${parsed.hostname}:${parsed.port || "5432"}:${database}:${user}:${password}\n`, { mode: 0o600 });
  try {
    const result = runCommand("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--file", dumpPath, "--host", parsed.hostname, "--port", parsed.port || "5432", "--username", user, database], {
      label: "pg_dump",
      env: { PGPASSFILE: pgpassPath },
      allowFailure: true,
      secrets: [env.DIRECT_URL, parsed.hostname, user, password]
    });
    if (result.status !== 0) {
      writeFileSync(dockerEnvPath, `PGPASSWORD=${password}\n`, { mode: 0o600 });
      const dockerDump = runCommandBuffer("docker", [
        "run", "--rm",
        "--env-file", dockerEnvPath,
        DISPOSABLE.image,
        "pg_dump", "--format=custom", "--no-owner", "--no-acl",
        "--host", parsed.hostname,
        "--port", parsed.port || "5432",
        "--username", user,
        database
      ], {
        label: "docker_pg_dump",
        secrets: [env.DIRECT_URL, parsed.hostname, user, password]
      });
      writeFileSync(dumpPath, dockerDump);
    }
    const bytes = statSync(dumpPath).size;
    assert.ok(bytes > 0, "pg_dump_empty");
    return { path: dumpPath, sha256: fileSha256(dumpPath), bytes, createdAt: new Date().toISOString() };
  } finally {
    safeRemove(pgpassPath);
    safeRemove(dockerEnvPath);
  }
}

function startPostgres(containerName: string, port: number) {
  const result = runCommand("docker", [
    "run", "-d", "--name", containerName,
    "-e", `POSTGRES_USER=${DISPOSABLE.dbUser}`,
    "-e", `POSTGRES_PASSWORD=${DISPOSABLE.dbPassword}`,
    "-e", `POSTGRES_DB=${DISPOSABLE.dbName}`,
    "-p", `127.0.0.1:${port}:5432`,
    DISPOSABLE.image
  ], { label: "postgres_start" });
  assert.equal(result.status, 0, "postgres_start_failed");
}

async function waitForPostgres(containerName: string) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const ready = runCommand("docker", ["exec", containerName, "pg_isready", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, "-d", DISPOSABLE.dbName], { label: "pg_isready", allowFailure: true });
    if (ready.status === 0) return;
    await delay(1_000);
  }
  throw new Error("postgres_not_ready");
}

function prepareDisposable(containerName: string, databaseName: string) {
  const existing = runCommand("docker", ["exec", "-i", containerName, "psql", "-h", "127.0.0.1", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", DISPOSABLE.dbUser, "-d", "postgres", "-c", `SELECT 1 FROM pg_database WHERE datname = '${databaseName}'`], { label: "checkdb" }).stdout.trim();
  if (existing !== "1") runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, databaseName], { label: "createdb" });
}

function prepareEmptyDatabase(containerName: string, databaseName: string) {
  runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, databaseName], { label: "dropdb", allowFailure: true });
  runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, databaseName], { label: "createdb" });
}

function restoreDump(containerName: string, databaseName: string, dumpPath: string, dropPublicBeforeRestore = true) {
  if (dropPublicBeforeRestore) runPsql(containerName, databaseName, "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public");
  runPsql(containerName, databaseName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
  const result = runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "--schema=public", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, "-d", databaseName], {
    label: "pg_restore",
    input: readFileSync(dumpPath)
  });
  assert.equal(result.status, 0, "pg_restore_failed");
}

function runPsql(containerName: string, databaseName: string, sql: string) {
  return runCommand("docker", ["exec", "-i", containerName, "psql", "-h", "127.0.0.1", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", DISPOSABLE.dbUser, "-d", databaseName, "-c", sql], { label: "psql" });
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error("no_free_port");
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function disposableUrl(port: number, databaseName: string) {
  return `postgresql://${DISPOSABLE.dbUser}:${DISPOSABLE.dbPassword}@127.0.0.1:${port}/${databaseName}?schema=public`;
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const env = { ...parseEnvFile(readFileSync(ENV_PATH, "utf8")), ...process.env };
  assert.equal(env.EDITORIAL_STAGING_BACKFILL_APPROVED, "true", "editorial_staging_backfill_approval_required");
  for (const flag of FORBIDDEN_APPROVAL_FLAGS) assert.notEqual(env[flag], "true", `${flag.toLowerCase()}_forbidden`);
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
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key]);
}

function parseEnvFile(content: string) {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    result[key] = value;
  }
  return result;
}

function parsePostgresUrl(value: string) {
  const parsed = new URL(value);
  assert.match(parsed.protocol, /^postgres/i, "postgres_url_required");
  return parsed;
}

function databaseName(parsed: URL) {
  return parsed.pathname.replace(/^\//, "");
}

function isSupabase(parsed: URL) {
  return parsed.hostname.includes("supabase");
}

function hasProjectRef(parsed: URL, expectedRef: string) {
  return parsed.hostname.toLowerCase().includes(expectedRef) || parsed.username.toLowerCase().includes(expectedRef);
}

function hostMatches(hostname: string, expectedHost: string, expectedRef: string) {
  return hostname.toLowerCase() === expectedHost.toLowerCase() || hostname.toLowerCase().includes(expectedRef);
}

function hasProductionSignal(parsed: URL, expectedRef: string) {
  const value = parsed.toString().toLowerCase();
  return value.includes("production") || value.includes("prod") || !value.includes(expectedRef);
}

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

function localPostgresMigrations() {
  return readdirSafe(path.join("prisma", "postgresql", "migrations")).length;
}

function readdirSafe(dir: string) {
  return existsSync(dir) ? readdirSync(dir).filter((entry) => !entry.startsWith(".") && statSync(path.join(dir, entry)).isDirectory()) : [];
}

function runNpx(args: string[], env: Env, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env: { ...env },
    secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_HOST, env.STAGING_EXPECTED_PROJECT_REF]
  });
}

function restoreSqliteClient() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite_prisma_generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined }
  });
}

function runCommand(command: string, args: string[], options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean; input?: Buffer; secrets?: readonly string[] } = { label: "command" }): CommandResult {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env,
    input: options.input,
    encoding: options.input ? undefined : "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitize(Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : result.stdout ?? "", options.secrets ?? []);
  const stderr = sanitize(Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : result.stderr ?? "", options.secrets ?? []);
  if (result.error && !options.allowFailure) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets ?? [])}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) throw new Error(`${options.label}_failed:${stdout}${stderr}`);
  return { status: result.status, stdout, stderr };
}

function runCommandBuffer(command: string, args: string[], options: { label: string; secrets?: readonly string[] }): Buffer {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    encoding: undefined,
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  if (result.error) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets ?? [])}`);
  if (typeof result.status === "number" && result.status !== 0) {
    throw new Error(`${options.label}_failed:${sanitize(result.stderr.toString("utf8"), options.secrets ?? [])}`);
  }
  return result.stdout;
}

function safeDump(dump: DumpInfo) {
  return { sha256: dump.sha256, bytes: dump.bytes, createdAt: dump.createdAt };
}

function fileSha256(filePath: string) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function cleanupContainer(containerName: string) {
  runCommand("docker", ["rm", "-f", containerName], { label: "container_cleanup", allowFailure: true });
  const remaining = runCommand("docker", ["ps", "-a", "--filter", `name=${containerName}`, "--format", "{{.Names}}"], { label: "verify_cleanup" }).stdout.trim();
  assert.equal(remaining, "", "container_cleanup_failed");
}

function safeRemove(targetPath: string) {
  if (!targetPath) return;
  rmSync(targetPath, { recursive: true, force: true });
}

function sanitize(value: string, secrets: readonly string[] = []) {
  let clean = value.replaceAll(DISPOSABLE.dbPassword, "[redacted-test-password]");
  for (const secret of secrets) clean = clean.split(secret).join("[redacted]");
  return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  if (isRecord(error)) {
    console.error(sanitize(JSON.stringify({
      message: typeof error.message === "string" ? error.message : "staging_editorial_backfill_rollout_failed",
      code: typeof error.code === "string" ? error.code : null,
      details: isRecord(error.details) ? error.details : {}
    }, null, 2)));
  } else {
    console.error("staging_editorial_backfill_rollout_failed");
  }
  process.exitCode = 1;
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
