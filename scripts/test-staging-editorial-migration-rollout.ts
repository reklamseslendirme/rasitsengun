import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";

const ENV_PATH = ".env.staging.local";
const STATE_DIR = path.join(process.cwd(), "var", "editorial-staging-migration-rollout");
const STATE_PATH = path.join(STATE_DIR, "state.json");
const DUMP_PATH = path.join(STATE_DIR, "rollback.dump");
const PGPASS_PATH = path.join(STATE_DIR, "pgpass.conf");
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const EDITORIAL_MIGRATION = "20260717010000_add_editorial_workflow_persistence_foundation";
const MIGRATION_PATH = path.join(process.cwd(), "prisma", "postgresql", "migrations", EDITORIAL_MIGRATION, "migration.sql");
const EDITORIAL_TABLES = ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"] as const;
const CONFIG = {
  image: "pgvector/pgvector:pg17",
  dbName: "rasit_editorial_rollout_restore",
  dbUser: "editorial_rollout_user",
  dbPassword: "editorial_rollout_password_2026",
  startPort: 55680,
  endPort: 55730
} as const;

type CommandResult = { status: number | null; stdout: string; stderr: string };
type Env = Record<string, string | undefined> & {
  DATABASE_URL: string;
  DIRECT_URL: string;
  APP_ENV: string;
  STAGING_EXPECTED_HOST: string;
  STAGING_EXPECTED_DATABASE: string;
  STAGING_EXPECTED_PROJECT_REF: string;
};
type Snapshot = {
  migrationRows: number;
  failedMigrations: number;
  tableCount: number;
  enumCount: number;
  foreignKeyCount: number;
  indexCount: number;
  userCount: number;
  superAdminCount: number;
  auditLogCount: number;
  editorialTableCount: number;
  editorialRows: Record<(typeof EDITORIAL_TABLES)[number], number>;
  legacyCounts: Record<string, number>;
  legacyFingerprint: string;
  sitemapCandidates: number;
};
type MigrationState = { applied: string[]; pending: string[] };
type RolloutState = {
  createdAt: string;
  projectFingerprint: string;
  postgresMajor: number;
  migrationName: string;
  migrationSha256: string;
  dump: { sha256: string; bytes: number; createdAt: string; path: string };
  before: Snapshot;
  restored: Snapshot;
  restoredMigrated: Snapshot;
  after: Snapshot;
  afterNoop: Snapshot;
  security: { disposable: PrivilegeSummary; staging: PrivilegeSummary };
  secondDeployNoop: boolean;
  driftZero: boolean;
};
type PrivilegeSummary = {
  tablePrivilegeRows: number;
  publicTablePrivilegeRows: number;
  authenticatedWriteRows: number;
  anonTablePrivilegeRows: number;
  sequencePrivilegeRows: number;
  rolesPresent: string[];
};
type QueryClient = Pick<PrismaClientType, "$queryRaw">;
type PrismaSql = { sql: typeof Prisma.sql };

async function main() {
  const env = loadAndValidateEnvironment();
  if (process.argv[2] === "worker") {
    await runWorker(env);
    return;
  }
  runParent(env);
}

function runParent(env: Env) {
  let shouldRestoreSqliteClient = false;
  try {
    prepareStateDir();
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    shouldRestoreSqliteClient = true;
    const worker = runNpx(["tsx", "scripts/test-staging-editorial-migration-rollout.ts", "worker"], env, "staging_editorial_migration_worker");
    process.stdout.write(worker.stdout);
    process.stderr.write(worker.stderr);
  } finally {
    safeRemove(PGPASS_PATH);
    if (shouldRestoreSqliteClient) runSqliteGenerate();
  }
}

async function runWorker(env: Env) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: withReadOnlyOptions(env.DIRECT_URL) } } });
  let success = false;
  let containerName = "";
  try {
    const migrationSha256 = migrationChecksum();
    assert.equal(migrationSha256, headMigrationChecksum(), "migration_checksum_mismatch");
    const postgresMajor = await readPostgresMajor(prisma, Prisma);
    assert.equal(postgresMajor, 17, "staging_postgres_major_mismatch");
    const migrationState = await readMigrationState(prisma, Prisma);
    const current = await readSnapshot(prisma, Prisma);
    const migrationAlreadyApplied = migrationState.applied.includes(EDITORIAL_MIGRATION) && migrationState.pending.length === 0;
    const before = migrationAlreadyApplied ? null : current;
    if (before) assertPreMigrationState(migrationState, before);
    else assertResumedPostMigrationState(migrationState, current);

    const dump = before ? runPgDump(env) : readExistingRollbackDump();
    containerName = `rasit-editorial-rollout-${randomBytes(4).toString("hex")}`;
    const disposable = await verifyDumpAndMigrationOnDisposable(containerName, dump, before, migrationSha256);
    const baseline = disposable.restored;

    if (before) {
      const beforeDeploy = await readMigrationState(prisma, Prisma);
      assert.deepEqual(beforeDeploy.pending, [EDITORIAL_MIGRATION], "staging_pending_changed_before_deploy");
      runRealMigrationDeploy(env);
    }
    const after = await readSnapshot(prisma, Prisma);
    const afterMigrationState = await readMigrationState(prisma, Prisma);
    assertPostMigrationState(afterMigrationState, baseline, after);
    const stagingSecurity = await readPrivilegeSummary(prisma, Prisma);
    assertPrivilegeSummary(stagingSecurity, "staging_privilege_check_failed");

    const secondDeploy = runRealMigrationDeploy(env);
    assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "staging_second_deploy_not_noop");
    const afterNoop = await readSnapshot(prisma, Prisma);
    assert.deepEqual(afterNoop, after, "staging_second_deploy_changed_metadata");
    runRealDriftCheck(env);

    const state: RolloutState = {
      createdAt: new Date().toISOString(),
      projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
      postgresMajor,
      migrationName: EDITORIAL_MIGRATION,
      migrationSha256,
      dump,
      before: baseline,
      restored: disposable.restored,
      restoredMigrated: disposable.migrated,
      after,
      afterNoop,
      security: { disposable: disposable.security, staging: stagingSecurity },
      secondDeployNoop: true,
      driftZero: true
    };
    writeFileSync(STATE_PATH, JSON.stringify(redactedState(state), null, 2), "utf8");
    printSafeSummary(state);
    success = true;
  } finally {
    await prisma.$disconnect();
    if (containerName) cleanupContainer(containerName);
    safeRemove(PGPASS_PATH);
    if (success) rmSync(STATE_DIR, { recursive: true, force: true });
  }
}

function assertPreMigrationState(migrationState: MigrationState, before: Snapshot) {
  assert.equal(before.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(before.migrationRows, 4, "staging_applied_migration_count_mismatch");
  assert.deepEqual(migrationState.pending, [EDITORIAL_MIGRATION], "staging_pending_migration_mismatch");
  assert.equal(before.editorialTableCount, 0, "staging_editorial_tables_unexpected");
  assert.equal(totalEditorialRows(before), 0, "staging_editorial_rows_unexpected_before_migration");
}

function assertResumedPostMigrationState(migrationState: MigrationState, current: Snapshot) {
  assert.equal(current.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(current.migrationRows, 5, "staging_resume_migration_count_mismatch");
  assert.deepEqual(migrationState.pending, [], "staging_resume_pending_migration_mismatch");
  assert.equal(current.editorialTableCount, EDITORIAL_TABLES.length, "staging_resume_editorial_table_count_mismatch");
  assert.equal(totalEditorialRows(current), 0, "staging_resume_editorial_rows_not_empty");
  assert.ok(existsSync(DUMP_PATH), "staging_resume_rollback_dump_missing");
}

function assertPostMigrationState(migrationState: MigrationState, before: Snapshot, after: Snapshot) {
  assert.equal(after.failedMigrations, 0, "staging_failed_migration_after_deploy");
  assert.equal(after.migrationRows, 5, "staging_migration_count_after_deploy_mismatch");
  assert.deepEqual(migrationState.pending, [], "staging_pending_after_deploy_mismatch");
  assert.equal(after.editorialTableCount, EDITORIAL_TABLES.length, "staging_editorial_table_count_after_deploy_mismatch");
  assert.equal(totalEditorialRows(after), 0, "staging_editorial_rows_after_deploy_not_empty");
  assertLegacyStable(before, after);
}

function assertLegacyStable(before: Snapshot, after: Snapshot) {
  assert.deepEqual(after.legacyCounts, before.legacyCounts, "legacy_counts_changed");
  assert.equal(after.legacyFingerprint, before.legacyFingerprint, "legacy_fingerprint_changed");
  assert.equal(after.auditLogCount, before.auditLogCount, "audit_log_count_changed");
  assert.equal(after.userCount, before.userCount, "user_count_changed");
  assert.equal(after.superAdminCount, before.superAdminCount, "super_admin_count_changed");
  assert.equal(after.sitemapCandidates, before.sitemapCandidates, "sitemap_candidates_changed");
}

async function verifyDumpAndMigrationOnDisposable(containerName: string, dump: RolloutState["dump"], before: Snapshot | null, migrationSha256: string) {
  let port: number = CONFIG.startPort;
  try {
    assert.equal(migrationSha256, migrationChecksum(), "disposable_migration_checksum_mismatch");
    port = await chooseFreePort(CONFIG.startPort, CONFIG.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);
    prepareDisposableExtensions(containerName);
    prepareSupabaseTestRoles(containerName);
    resetDisposablePublicSchema(containerName);
    restoreDump(containerName, dump.path);
    const databaseUrl = disposableUrl(port, CONFIG.dbUser, CONFIG.dbPassword);

    const { PrismaClient, Prisma, Role } = await import("@prisma/client");
    const disposablePrisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    try {
      const restored = await readSnapshot(disposablePrisma, Prisma);
      assert.equal(restored.migrationRows, 4, "restore_migration_count_mismatch");
      assert.equal(restored.failedMigrations, 0, "restore_failed_migration_detected");
      assert.equal(restored.editorialTableCount, 0, "restore_editorial_tables_unexpected");
      if (before) assertLegacyStable(before, restored);

      runDisposableNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "disposable_pending_migration");
      const secondDeploy = runDisposableNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "disposable_second_deploy");
      assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "disposable_second_deploy_not_noop");
      runDisposableNpx(["prisma", "validate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "disposable_prisma_validate");
      runDisposableDriftCheck(databaseUrl);

      const migrated = await readSnapshot(disposablePrisma, Prisma);
      assert.equal(migrated.migrationRows, 5, "disposable_migration_count_after_migrate_mismatch");
      assert.equal(migrated.failedMigrations, 0, "disposable_failed_migration_after_migrate");
      assert.equal(migrated.editorialTableCount, EDITORIAL_TABLES.length, "disposable_editorial_tables_missing");
      assert.equal(totalEditorialRows(migrated), 0, "disposable_editorial_rows_not_empty");
      assertLegacyStable(restored, migrated);
      await assertEditorialConstraints(disposablePrisma, Prisma);
      const security = await readPrivilegeSummary(disposablePrisma, Prisma);
      assertPrivilegeSummary(security, "disposable_privilege_check_failed");
      await runDisposablePersistenceSmoke(disposablePrisma, Role);
      assert.equal(totalEditorialRows(await readSnapshot(disposablePrisma, Prisma)), 0, "disposable_smoke_cleanup_failed");
      return { restored, migrated, security };
    } finally {
      await disposablePrisma.$disconnect();
    }
  } finally {
    cleanupContainer(containerName);
  }
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...fileEnv, ...process.env };
  assert.equal(env.EDITORIAL_STAGING_MIGRATION_APPROVED, "true", "editorial_staging_migration_approval_required");
  for (const forbidden of ["EDITORIAL_STAGING_BACKFILL_APPROVED", "EDITORIAL_STAGING_LEGACY_LINK_APPROVED", "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED", "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"] as const) {
    assert.notEqual(env[forbidden], "true", `${forbidden.toLowerCase()}_forbidden`);
  }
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

async function readPostgresMajor(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

async function readMigrationState(prisma: QueryClient, Prisma: PrismaSql): Promise<MigrationState> {
  const rows = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>(Prisma.sql`
    SELECT migration_name, finished_at, rolled_back_at
    FROM "_prisma_migrations"
    ORDER BY migration_name
  `);
  assert.ok(rows.every((row) => row.finished_at && !row.rolled_back_at), "failed_migration_detected");
  const applied = rows.map((row) => row.migration_name);
  const pending = localPostgresMigrations().filter((migration) => !applied.includes(migration));
  return { applied, pending };
}

async function readSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<Snapshot> {
  const tableFlags = await prisma.$queryRaw<Array<{ table_name: string }>>(Prisma.sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
  `);
  const existingEditorialTables = new Set(tableFlags.map((row) => row.table_name));
  const rows = await prisma.$queryRaw<Array<{
    migration_rows: bigint;
    failed_migrations: bigint;
    table_count: bigint;
    enum_count: bigint;
    foreign_key_count: bigint;
    index_count: bigint;
    user_count: bigint;
    super_admin_count: bigint;
    audit_log_count: bigint;
    city_service_landing_count: bigint;
    service_area_count: bigint;
    article_count: bigint;
    faq_count: bigint;
    glossary_term_count: bigint;
    knowledge_document_count: bigint;
    content_draft_count: bigint;
    legacy_fingerprint: string;
    sitemap_candidates: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations") AS migration_rows,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS table_count,
      (SELECT COUNT(*) FROM pg_type WHERE typcategory = 'E' AND typnamespace = 'public'::regnamespace) AS enum_count,
      (SELECT COUNT(*) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace) AS foreign_key_count,
      (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public') AS index_count,
      (SELECT COUNT(*) FROM "User") AS user_count,
      (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role") AS super_admin_count,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_log_count,
      (SELECT COUNT(*) FROM "CityServiceLanding") AS city_service_landing_count,
      (SELECT COUNT(*) FROM "ServiceArea") AS service_area_count,
      (SELECT COUNT(*) FROM "Article") AS article_count,
      (SELECT COUNT(*) FROM "FAQ") AS faq_count,
      (SELECT COUNT(*) FROM "GlossaryTerm") AS glossary_term_count,
      (SELECT COUNT(*) FROM "KnowledgeDocument") AS knowledge_document_count,
      (SELECT COUNT(*) FROM "ContentDraft") AS content_draft_count,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, slug AS marker FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug FROM "Article"
          UNION ALL SELECT 'glossary', id, slug FROM "GlossaryTerm"
          UNION ALL SELECT 'landing', id, slug FROM "CityServiceLanding"
          UNION ALL SELECT 'knowledge', id, slug FROM "KnowledgeDocument"
        ) critical
      ) AS legacy_fingerprint,
      (
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60)
      ) AS sitemap_candidates
  `);
  const row = rows[0];
  assert.ok(row, "snapshot_missing");
  const editorialRows = await readEditorialRows(prisma, Prisma, existingEditorialTables);
  return {
    migrationRows: Number(row.migration_rows),
    failedMigrations: Number(row.failed_migrations),
    tableCount: Number(row.table_count),
    enumCount: Number(row.enum_count),
    foreignKeyCount: Number(row.foreign_key_count),
    indexCount: Number(row.index_count),
    userCount: Number(row.user_count),
    superAdminCount: Number(row.super_admin_count),
    auditLogCount: Number(row.audit_log_count),
    editorialTableCount: existingEditorialTables.size,
    editorialRows,
    legacyCounts: {
      CityServiceLanding: Number(row.city_service_landing_count),
      ServiceArea: Number(row.service_area_count),
      Article: Number(row.article_count),
      FAQ: Number(row.faq_count),
      GlossaryTerm: Number(row.glossary_term_count),
      KnowledgeDocument: Number(row.knowledge_document_count),
      ContentDraft: Number(row.content_draft_count)
    },
    legacyFingerprint: row.legacy_fingerprint,
    sitemapCandidates: Number(row.sitemap_candidates)
  };
}

async function readEditorialRows(prisma: QueryClient, Prisma: PrismaSql, existing: Set<string>) {
  const counts: Record<(typeof EDITORIAL_TABLES)[number], number> = {
    EditorialItem: 0,
    EditorialRevision: 0,
    EditorialApproval: 0,
    EditorialPublication: 0,
    EditorialTargetLink: 0
  };
  if (existing.size === 0) return counts;
  const rows = await prisma.$queryRaw<Array<{
    editorial_item: bigint;
    editorial_revision: bigint;
    editorial_approval: bigint;
    editorial_publication: bigint;
    editorial_target_link: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "EditorialItem") AS editorial_item,
      (SELECT COUNT(*) FROM "EditorialRevision") AS editorial_revision,
      (SELECT COUNT(*) FROM "EditorialApproval") AS editorial_approval,
      (SELECT COUNT(*) FROM "EditorialPublication") AS editorial_publication,
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS editorial_target_link
  `);
  const row = rows[0];
  assert.ok(row, "editorial_row_snapshot_missing");
  return {
    EditorialItem: Number(row.editorial_item),
    EditorialRevision: Number(row.editorial_revision),
    EditorialApproval: Number(row.editorial_approval),
    EditorialPublication: Number(row.editorial_publication),
    EditorialTargetLink: Number(row.editorial_target_link)
  };
}

async function readPrivilegeSummary(prisma: QueryClient, Prisma: PrismaSql): Promise<PrivilegeSummary> {
  const roles = await prisma.$queryRaw<Array<{ rolname: string }>>(Prisma.sql`
    SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
  `);
  const tablePrivileges = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
  `);
  const publicPrivileges = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      AND grantee = 'PUBLIC'
  `);
  const authenticatedWrites = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      AND grantee = 'authenticated'
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
  `);
  const anonPrivileges = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      AND grantee = 'anon'
  `);
  const sequencePrivileges = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM information_schema.role_usage_grants
    WHERE object_schema = 'public'
      AND object_type = 'SEQUENCE'
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
  `);
  return {
    tablePrivilegeRows: Number(tablePrivileges[0]?.count ?? 0),
    publicTablePrivilegeRows: Number(publicPrivileges[0]?.count ?? 0),
    authenticatedWriteRows: Number(authenticatedWrites[0]?.count ?? 0),
    anonTablePrivilegeRows: Number(anonPrivileges[0]?.count ?? 0),
    sequencePrivilegeRows: Number(sequencePrivileges[0]?.count ?? 0),
    rolesPresent: roles.map((row) => row.rolname).sort()
  };
}

function assertPrivilegeSummary(summary: PrivilegeSummary, message: string) {
  assert.equal(summary.publicTablePrivilegeRows, 0, message);
  assert.equal(summary.authenticatedWriteRows, 0, message);
  assert.equal(summary.anonTablePrivilegeRows, 0, message);
  assert.equal(summary.sequencePrivilegeRows, 0, message);
}

async function assertEditorialConstraints(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ conname: string }>>(Prisma.sql`
    SELECT conname
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace
      AND conname IN (
        'EditorialApproval_editorialItemId_editorialRevisionId_fkey',
        'EditorialPublication_editorialItemId_editorialRevisionId_fkey',
        'EditorialTargetLink_exactly_one_target_check',
        'EditorialTargetLink_family_target_check',
        'EditorialRevision_human_creator_check'
      )
  `);
  assert.equal(rows.length, 5, "editorial_constraints_missing");
}

async function runDisposablePersistenceSmoke(prisma: import("@prisma/client").PrismaClient, Role: typeof import("@prisma/client").Role) {
  const { createEditorialPersistenceService } = await import("../lib/editorial/persistence-service");
  const marker = `editorial_rollout_smoke_${randomBytes(4).toString("hex")}`;
  const service = createEditorialPersistenceService(prisma);
  await prisma.user.createMany({
    data: [
      { id: `${marker}_admin`, email: `${marker}.admin@example.test`, role: Role.SUPER_ADMIN, name: "Editorial Rollout Admin" },
      { id: `${marker}_editor`, email: `${marker}.editor@example.test`, role: Role.EDITOR, name: "Editorial Rollout Editor" },
      { id: `${marker}_lawyer`, email: `${marker}.lawyer@example.test`, role: Role.LAWYER, name: "Editorial Rollout Lawyer" }
    ]
  });
  const article = await prisma.article.create({ data: { id: `${marker}_article`, title: "Editorial rollout smoke", slug: `${marker}-article`, excerpt: "Smoke", content: "Synthetic restore content.", category: "Smoke" } });
  const initial = await service.createEditorialItemWithInitialRevision({
    contentFamily: "ARTICLE",
    target: { contentFamily: "ARTICLE", articleId: article.id },
    expectedTargetFamily: "ARTICLE",
    initialStatus: "IN_REVIEW",
    sourceType: "HUMAN",
    title: "Editorial rollout smoke",
    content: "Synthetic restore content.",
    contentHash: `${marker}_hash_v1`,
    contentScore: 80,
    uniquenessScore: 70,
    actorUserId: `${marker}_editor`,
    publicVisibilityAllowed: true
  });
  const approved = await service.approveEditorialRevision({
    editorialItemId: initial.editorialItemId,
    revisionId: initial.revisionId ?? "",
    approvedByUserId: `${marker}_lawyer`,
    expectedItemVersion: initial.version
  });
  await service.publishEditorialRevision({
    editorialItemId: initial.editorialItemId,
    revisionId: initial.revisionId ?? "",
    actorUserId: `${marker}_admin`,
    expectedItemVersion: approved.version,
    publicationGateInput: {
      workflowStatus: "APPROVED",
      legalApprovalPresent: true,
      approvedByUserIdPresent: true,
      approvedAtPresent: true,
      currentRevisionMatchesApprovedRevision: true,
      contentScore: 80,
      uniquenessScore: 70,
      sourceRequirementsSatisfied: true,
      legalRiskFlagsResolved: true,
      riskFlags: [],
      technicalSeoPassed: true,
      canonicalValid: true,
      schemaValid: true,
      slugValid: true,
      internalLinksValid: true,
      noindexRequested: false,
      scheduledAt: null,
      currentTime: new Date(),
      contentFamily: "ARTICLE",
      publicVisibilityAllowed: true
    }
  });
  await prisma.$transaction(async (tx) => {
    await tx.auditLog.deleteMany({ where: { entityId: initial.editorialItemId } });
    await tx.editorialPublication.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
    await tx.editorialApproval.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
    await tx.editorialTargetLink.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
    await tx.editorialRevision.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
    await tx.editorialItem.deleteMany({ where: { id: initial.editorialItemId } });
    await tx.article.deleteMany({ where: { id: article.id } });
    await tx.user.deleteMany({ where: { id: { startsWith: marker } } });
  });
}

function runPgDump(env: Env) {
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const port = directUrl.port || "5432";
  const password = decodeURIComponent(directUrl.password);
  const username = decodeURIComponent(directUrl.username);
  const database = databaseName(directUrl);
  const pgpass = `${directUrl.hostname}:${port}:${database}:${username}:${password}\n`;
  const result = runCommand("docker", [
    "run", "--rm", "-i", "--name", `editorial-rollout-pgdump-${randomBytes(4).toString("hex")}`,
    "--env", "PGHOST", "--env", "PGPORT", "--env", "PGDATABASE", "--env", "PGUSER", "--env", "PGSSLMODE", "--env", "PGPASSFILE",
    "-v", `${path.resolve(STATE_DIR)}:/dump`,
    CONFIG.image,
    "sh", "-lc", "umask 077; cat > /tmp/pgpass; PGPASSFILE=/tmp/pgpass pg_dump --format=custom --schema=public --exclude-extension=supabase_vault --exclude-schema=vault --no-owner --no-acl --file /dump/rollback.dump"
  ], {
    label: "staging_rollout_pg_dump",
    env: {
      PGHOST: directUrl.hostname,
      PGPORT: port,
      PGDATABASE: database,
      PGUSER: username,
      PGSSLMODE: directUrl.searchParams.get("sslmode") ?? "require",
      PGPASSFILE: "/tmp/pgpass"
    },
    input: pgpass,
    secrets: [env.DATABASE_URL, env.DIRECT_URL, directUrl.hostname, username, password, env.STAGING_EXPECTED_PROJECT_REF]
  });
  assert.equal(result.status, 0, "staging_rollout_pg_dump_failed");
  assert.ok(existsSync(DUMP_PATH), "staging_rollout_dump_missing");
  const bytes = statSync(DUMP_PATH).size;
  assert.ok(bytes > 0, "staging_rollout_dump_empty");
  const sha256 = createHash("sha256").update(readFileSync(DUMP_PATH)).digest("hex");
  return { path: DUMP_PATH, sha256, bytes, createdAt: new Date().toISOString() };
}

function readExistingRollbackDump() {
  assert.ok(existsSync(DUMP_PATH), "staging_rollout_existing_dump_missing");
  const bytes = statSync(DUMP_PATH).size;
  assert.ok(bytes > 0, "staging_rollout_existing_dump_empty");
  const sha256 = createHash("sha256").update(readFileSync(DUMP_PATH)).digest("hex");
  return { path: DUMP_PATH, sha256, bytes, createdAt: new Date().toISOString() };
}

function startPostgres(containerName: string, port: number) {
  const result = runCommand("docker", [
    "run", "-d", "--name", containerName,
    "-e", `POSTGRES_USER=${CONFIG.dbUser}`,
    "-e", `POSTGRES_PASSWORD=${CONFIG.dbPassword}`,
    "-e", `POSTGRES_DB=${CONFIG.dbName}`,
    "-p", `127.0.0.1:${port}:5432`,
    CONFIG.image
  ], { label: "rollout_restore_postgres_start", env: {}, secrets: [] });
  assert.equal(result.status, 0, "rollout_restore_postgres_start_failed");
}

async function waitForPostgres(containerName: string) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const result = runCommand("docker", ["exec", containerName, "pg_isready", "-U", CONFIG.dbUser, "-d", CONFIG.dbName], { label: "rollout_restore_pg_isready", env: {}, secrets: [], allowFailure: true });
    if (result.status === 0) {
      const smoke = runCommand("docker", ["exec", "-i", containerName, "psql", "-v", "ON_ERROR_STOP=1", "-U", CONFIG.dbUser, "-d", CONFIG.dbName, "-c", "SELECT 1"], { label: "rollout_restore_psql_ready", env: {}, secrets: [], allowFailure: true });
      if (smoke.status === 0) return;
    }
    await delay(1_500);
  }
  throw new Error("rollout_restore_postgres_not_ready");
}

function prepareDisposableExtensions(containerName: string) {
  runPsql(containerName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
}

function prepareSupabaseTestRoles(containerName: string) {
  runPsql(containerName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
}

function resetDisposablePublicSchema(containerName: string) {
  runPsql(containerName, "DROP SCHEMA IF EXISTS public CASCADE");
}

function restoreDump(containerName: string, dumpPath: string) {
  const result = runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "-U", CONFIG.dbUser, "-d", CONFIG.dbName], {
    label: "rollout_restore_pg_restore",
    input: readFileSync(dumpPath),
    env: {},
    secrets: []
  });
  assert.equal(result.status, 0, "rollout_restore_pg_restore_failed");
}

function runPsql(containerName: string, sql: string) {
  const started = Date.now();
  let result: CommandResult = { status: null, stdout: "", stderr: "" };
  while (Date.now() - started < 30_000) {
    result = runCommand("docker", ["exec", "-i", containerName, "psql", "-v", "ON_ERROR_STOP=1", "-U", CONFIG.dbUser, "-d", CONFIG.dbName, "-c", sql], { label: "rollout_restore_psql", env: {}, secrets: [], allowFailure: true });
    if (result.status === 0) return;
    if (!/starting up|shutting down|could not connect|connection refused/i.test(`${result.stdout}\n${result.stderr}`)) break;
  }
  assert.equal(result.status, 0, "rollout_restore_psql_failed");
}

function runRealMigrationDeploy(env: Env) {
  return runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], realMigrationEnv(env), "staging_real_editorial_migrate_deploy");
}

function runRealDriftCheck(env: Env) {
  const result = runNpx(["prisma", "migrate", "diff", "--from-schema-datasource", "prisma/postgresql/schema.prisma", "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"], realMigrationEnv(env), "staging_real_editorial_drift_check", true);
  assert.equal(result.status, 0, "staging_real_editorial_drift_detected");
}

function runDisposableDriftCheck(databaseUrl: string) {
  const result = runDisposableNpx(["prisma", "migrate", "diff", "--from-url", databaseUrl, "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"], databaseUrl, "disposable_rollout_drift_check", true);
  assert.equal(result.status, 0, "disposable_rollout_drift_detected");
}

function runDisposableNpx(args: string[], databaseUrl: string, label: string, allowFailure = false) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
    secrets: [databaseUrl, CONFIG.dbPassword],
    allowFailure
  });
}

function runNpx(args: string[], env: Record<string, string | undefined>, label: string, allowFailure = false) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env,
    secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_PROJECT_REF],
    allowFailure
  });
}

function realMigrationEnv(env: Env): Env {
  return { ...env, DATABASE_URL: env.DIRECT_URL, DIRECT_URL: env.DIRECT_URL };
}

function runSqliteGenerate() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite_prisma_generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined },
    secrets: []
  });
}

function cleanupContainer(containerName: string) {
  runCommand("docker", ["rm", "-f", containerName], { label: "rollout_restore_container_cleanup", env: {}, secrets: [], allowFailure: true });
}

function printSafeSummary(state: RolloutState) {
  console.log(JSON.stringify({
    appEnv: "staging",
    projectFingerprint: state.projectFingerprint,
    postgresMajorVersion: state.postgresMajor,
    migration: {
      name: state.migrationName,
      sha256: state.migrationSha256,
      beforeRows: state.before.migrationRows,
      afterRows: state.after.migrationRows,
      pendingAfter: 0,
      secondDeploy: "no-op",
      drift: "zero"
    },
    dump: { sha256: state.dump.sha256, bytes: state.dump.bytes, createdAt: state.dump.createdAt },
    disposableRestore: {
      legacyCountsMatch: JSON.stringify(state.restored.legacyCounts) === JSON.stringify(state.before.legacyCounts),
      migrationRowsAfter: state.restoredMigrated.migrationRows,
      editorialTablesAfterMigration: state.restoredMigrated.editorialTableCount,
      editorialRowsAfterMigration: totalEditorialRows(state.restoredMigrated),
      security: state.security.disposable
    },
    realStaging: {
      editorialTables: state.after.editorialTableCount,
      editorialRows: state.after.editorialRows,
      legacyCountsStable: JSON.stringify(state.after.legacyCounts) === JSON.stringify(state.before.legacyCounts),
      legacyFingerprintStable: state.after.legacyFingerprint === state.before.legacyFingerprint,
      auditLogStable: state.after.auditLogCount === state.before.auditLogCount,
      usersStable: state.after.userCount === state.before.userCount,
      superAdminsStable: state.after.superAdminCount === state.before.superAdminCount,
      sitemapStable: state.after.sitemapCandidates === state.before.sitemapCandidates,
      security: state.security.staging
    },
    backfill: "not_run",
    cleanup: "scheduled"
  }, null, 2));
}

function redactedState(state: RolloutState) {
  return { ...state, dump: { sha256: state.dump.sha256, bytes: state.dump.bytes, createdAt: state.dump.createdAt, path: "[redacted-temp]" } };
}

function prepareStateDir() {
  mkdirSync(STATE_DIR, { recursive: true });
  safeRemove(STATE_PATH);
  safeRemove(PGPASS_PATH);
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error("rollout_restore_no_free_port");
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function disposableUrl(port: number, user: string, password: string) {
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${port}/${CONFIG.dbName}?schema=public`;
}

function migrationChecksum() {
  return createHash("sha256").update(readFileSync(MIGRATION_PATH)).digest("hex");
}

function headMigrationChecksum() {
  const result = runCommand("git", ["show", `HEAD:prisma/postgresql/migrations/${EDITORIAL_MIGRATION}/migration.sql`], { label: "git_show_migration", env: {}, secrets: [] });
  return createHash("sha256").update(result.stdout).digest("hex");
}

function localPostgresMigrations() {
  return readDirNames(path.join(process.cwd(), "prisma", "postgresql", "migrations")).filter((name) => name !== "migration_lock.toml").sort();
}

function readDirNames(directory: string) {
  return existsSync(directory) ? readdirSync(directory).filter((name) => existsSync(path.join(directory, name, "migration.sql"))) : [];
}

function totalEditorialRows(snapshot: Snapshot) {
  return Object.values(snapshot.editorialRows).reduce((sum, count) => sum + count, 0);
}

function withReadOnlyOptions(value: string) {
  const url = parsePostgresUrl(value);
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=5000");
  return url.toString();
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

function safeRemove(filePath: string) {
  rmSync(filePath, { force: true });
}

function runCommand(command: string, args: string[], options: { label: string; env: Record<string, string | undefined>; secrets: readonly (string | undefined)[]; allowFailure?: boolean; input?: string | Buffer }): CommandResult {
  const childEnv = { ...process.env };
  for (const [key, value] of Object.entries(options.env)) {
    if (value === undefined) delete childEnv[key];
    else childEnv[key] = value;
  }
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: childEnv,
    input: options.input,
    encoding: Buffer.isBuffer(options.input) ? undefined : "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitize(Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : result.stdout ?? "", options.secrets);
  const stderr = sanitize(Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : result.stderr ?? "", options.secrets);
  if (result.error && !options.allowFailure) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets)}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) throw new Error(`${options.label}_failed:${stdout}${stderr}`);
  return { status: result.status, stdout, stderr };
}

function sanitize(value: string, secrets: readonly (string | undefined)[]) {
  let clean = value;
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  return clean
    .replaceAll(CONFIG.dbPassword, "[redacted-rollout-password]")
    .replace(/connection to server at "[^"]+" \([^)]+\)/gi, "connection to server at [redacted]")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message, []) : "staging_editorial_migration_rollout_failed");
  process.exitCode = 1;
});
