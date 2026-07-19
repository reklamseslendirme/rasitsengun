import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";

const ENV_PATH = ".env.staging.local";
const STATE_DIR = path.join(process.cwd(), "var", "editorial-staging-security-hardening-rollout");
const OLD_ROLLBACK_DUMP = path.join(process.cwd(), "var", "editorial-staging-migration-rollout", "rollback.dump");
const OLD_ROLLBACK_DUMP_SHA256 = "9bdd63fa72e99c578d90cb8737bbdc257c639cac420b3b71237978df391ec554";
const OLD_ROLLBACK_DUMP_BYTES = 137362;
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const PERSISTENCE_MIGRATION = "20260717010000_add_editorial_workflow_persistence_foundation";
const EXPECTED_PERSISTENCE_SHA256 = "25f7a7e0ac32a0ea8f888baf56cacd790d7eb92866cf973eeb9321443ae3e799";
const HARDENING_MIGRATION = "20260718010000_harden_editorial_privileges";
const EXPECTED_HARDENING_SHA256 = "118c6c42aae3597ddeaed9b0dffb84c260fe34f5ee2696ad691b558faacfdb79";
const EDITORIAL_TABLES = ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"] as const;
const ROLES = ["PUBLIC", "anon", "authenticated"] as const;
const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
const SEQUENCE_PRIVILEGES = ["USAGE", "SELECT", "UPDATE"] as const;
const CONFIG = {
  image: "pgvector/pgvector:pg17",
  dbName: "rasit_editorial_security_hardening",
  restoreDbName: "rasit_editorial_security_hardening_restore",
  dbUser: "editorial_security_hardening_user",
  dbPassword: "editorial_security_hardening_password_2026",
  startPort: 55800,
  endPort: 55860
} as const;

type Env = Record<string, string | undefined> & {
  DATABASE_URL: string;
  DIRECT_URL: string;
  APP_ENV: string;
  STAGING_EXPECTED_HOST: string;
  STAGING_EXPECTED_DATABASE: string;
  STAGING_EXPECTED_PROJECT_REF: string;
};
type CommandResult = { status: number | null; stdout: string; stderr: string };
type QueryClient = Pick<PrismaClientType, "$queryRaw" | "$disconnect">;
type PrismaSql = { sql: typeof Prisma.sql };
type RoleName = (typeof ROLES)[number];
type TablePrivilege = (typeof TABLE_PRIVILEGES)[number];
type SequencePrivilege = (typeof SEQUENCE_PRIVILEGES)[number];
type EditorialTable = (typeof EDITORIAL_TABLES)[number];
type Snapshot = {
  migrationRows: number;
  failedMigrations: number;
  pendingMigrations: number;
  tableCount: number;
  enumCount: number;
  foreignKeyCount: number;
  indexCount: number;
  userCount: number;
  superAdminCount: number;
  auditLogCount: number;
  legacyCounts: Record<string, number>;
  legacyFingerprint: string;
  legacyAclFingerprint: string;
  legacyRlsFingerprint: string;
  sitemapCandidates: number;
  editorialTables: number;
  editorialRows: Record<EditorialTable, number>;
  editorialAclFingerprint: string;
  editorialRlsFingerprint: string;
  schemaAclFingerprint: string;
  defaultAclFingerprint: string;
  sequencePrivilegeFingerprint: string;
};
type PrivilegeSummary = {
  table: Record<RoleName, Record<TablePrivilege, number>>;
  sequence: Record<RoleName, Record<SequencePrivilege, number>>;
  schemaUsage: Record<RoleName, boolean>;
  schemaCreate: Record<RoleName, boolean>;
  rlsEnabled: number;
  rlsForced: number;
  policyCount: number;
  defaultAclRisk: Record<RoleName, { tables: number; sequences: number; functions: number }>;
  defaultAclResidualGrants: number;
  postgrestRisk: "POTENTIALLY_WRITABLE" | "NOT_EXPOSED_BY_PRIVILEGE";
  tableRisk: "CRITICAL_DIRECT_WRITE" | "SAFE_NO_PUBLIC_ROLE_ACCESS";
};
type DumpInfo = { path: string; sha256: string; bytes: number; createdAt: string };
type DisposableResult = {
  restored: Snapshot;
  risky: PrivilegeSummary;
  hardened: Snapshot;
  hardenedSecurity: PrivilegeSummary;
  denial: Record<"anon" | "authenticated", "pass">;
  runtime: "pass";
  futureDefaultAcl: "pass";
  secondDeploy: "no-op";
  drift: "zero";
  restore: "pass";
};

async function main() {
  const env = loadAndValidateEnvironment();
  if (process.argv[2] === "worker") {
    await runWorker(env);
    return;
  }
  runParent(env);
}

function runParent(env: Env) {
  let generatedPostgresClient = false;
  try {
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    generatedPostgresClient = true;
    const worker = runNpx(["tsx", "scripts/test-staging-editorial-security-hardening-rollout.ts", "worker"], env, "staging_editorial_security_hardening_worker");
    process.stdout.write(worker.stdout);
    process.stderr.write(worker.stderr);
    assert.equal(worker.status, 0, "staging_editorial_security_hardening_worker_failed");
  } finally {
    if (generatedPostgresClient) restoreSqliteClient();
  }
}

async function runWorker(env: Env) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: withReadOnlyOptions(env.DIRECT_URL) } } });
  const createdDumpPaths: string[] = [];
  let containerName = "";
  let success = false;
  try {
    assertSourceIntegrity();
    const postgresMajor = await readPostgresMajor(prisma, Prisma);
    assert.equal(postgresMajor, 17, "staging_postgres_major_mismatch");
    const before = await readSnapshot(prisma, Prisma);
    const beforeSecurity = await readPrivilegeSummary(prisma, Prisma);
    let dump: DumpInfo;
    let disposable: DisposableResult;
    let after: Snapshot;
    let afterSecurity: PrivilegeSummary;
    let rolloutMode: "applied" | "already_applied";
    if (before.migrationRows === 5 && before.pendingMigrations === 1) {
      assertPreMigrationState(before, beforeSecurity);
      dump = runFreshPgDump(env);
      createdDumpPaths.push(dump.path);
      assertFreshDump(dump);
      containerName = `rasit-editorial-security-hardening-${randomBytes(4).toString("hex")}`;
      disposable = await runDisposableAcceptance(containerName, dump, before);

      const stateBeforeDeploy = await readSnapshot(prisma, Prisma);
      assert.deepEqual(stateBeforeDeploy, before, "staging_changed_before_deploy");
      assertForbiddenApprovalsAbsent(env);
      const deploy = runRealMigrationDeploy(env);
      assertNoSecretLeak(deploy);

      after = await readSnapshot(prisma, Prisma);
      afterSecurity = await readPrivilegeSummary(prisma, Prisma);
      assertPostMigrationState(before, after, afterSecurity);
      rolloutMode = "applied";
    } else if (before.migrationRows === 6 && before.pendingMigrations === 0) {
      assertAlreadyHardenedState(before, beforeSecurity);
      dump = findExistingPreHardeningDump();
      createdDumpPaths.push(dump.path);
      assertFreshDump(dump);
      containerName = `rasit-editorial-security-hardening-${randomBytes(4).toString("hex")}`;
      disposable = await runDisposableAcceptance(containerName, dump, before);
      after = await readSnapshot(prisma, Prisma);
      afterSecurity = await readPrivilegeSummary(prisma, Prisma);
      assert.deepEqual(after, before, "staging_post_hardening_acceptance_changed_snapshot");
      assertHardenedSecurity(afterSecurity, "staging");
      rolloutMode = "already_applied";
    } else {
      throw new Error("staging_migration_state_unexpected");
    }
    await runReadonlyRuntimeSmoke(prisma, Prisma);

    const secondDeploy = runRealMigrationDeploy(env);
    assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "staging_second_deploy_not_noop");
    const afterNoop = await readSnapshot(prisma, Prisma);
    assert.deepEqual(afterNoop, after, "staging_noop_changed_snapshot");
    runRealDriftCheck(env);

    printSafeSummary({
      rolloutMode,
      postgresMajor,
      persistenceSha256: migrationChecksum(PERSISTENCE_MIGRATION),
      hardeningSha256: migrationChecksum(HARDENING_MIGRATION),
      dump,
      before,
      beforeSecurity,
      disposable,
      after,
      afterSecurity,
      afterNoop
    });
    success = true;
  } finally {
    await prisma.$disconnect();
    if (containerName) cleanupContainer(containerName);
    if (success) {
      for (const dumpPath of createdDumpPaths) safeRemove(dumpPath);
      safeRemove(STATE_DIR);
    }
    verifyOldRollbackDump();
  }
}

function assertSourceIntegrity() {
  assert.equal(migrationChecksum(PERSISTENCE_MIGRATION), EXPECTED_PERSISTENCE_SHA256, "persistence_migration_checksum_mismatch");
  const hardeningSha256 = migrationChecksum(HARDENING_MIGRATION);
  assert.equal(hardeningSha256, EXPECTED_HARDENING_SHA256, "hardening_migration_checksum_mismatch");
  assert.equal(hardeningSha256, headMigrationChecksum(HARDENING_MIGRATION), "hardening_head_checksum_mismatch");
  const sql = readFileSync(migrationPath(HARDENING_MIGRATION), "utf8");
  for (const table of EDITORIAL_TABLES) assert.ok(sql.includes(`"${table}"`), "hardening_expected_table_missing");
  for (const legacy of ["User", "AuditLog", "KnowledgeDocument", "ContentDraft", "Article", "ServiceArea", "CityServiceLanding", "FAQ", "GlossaryTerm"]) {
    assert.ok(!sql.includes(`"${legacy}"`), "hardening_legacy_table_reference_forbidden");
  }
  assert.ok(!/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP)\b/i.test(sql), "hardening_data_or_drop_sql_forbidden");
  assert.ok(!/ON ALL TABLES IN SCHEMA public/i.test(sql), "hardening_broad_table_revoke_forbidden");
  assert.ok(!/ON ALL SEQUENCES IN SCHEMA public/i.test(sql), "hardening_broad_sequence_revoke_forbidden");
  assert.ok(!/\bGRANT\b[\s\S]*\bTO\s+(anon|authenticated)\b/i.test(sql), "hardening_grant_to_api_roles_forbidden");
  assert.ok(!/REVOKE\s+USAGE\s+ON\s+SCHEMA\s+public/i.test(sql), "hardening_schema_usage_revoke_forbidden");
  assert.ok(!/CREATE\s+POLICY/i.test(sql), "hardening_policy_creation_forbidden");
  assert.equal(countMatches(sql, /ENABLE ROW LEVEL SECURITY/g), 5, "hardening_rls_enable_count_mismatch");
  assert.ok(!/\bservice_role\b|\bOWNER\b/i.test(sql), "hardening_owner_or_service_role_change_forbidden");
  verifyOldRollbackDump();
}

function assertPreMigrationState(before: Snapshot, security: PrivilegeSummary) {
  assert.equal(before.migrationRows, 5, "staging_applied_migration_count_mismatch");
  assert.equal(before.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(before.pendingMigrations, 1, "staging_pending_migration_count_mismatch");
  assert.equal(before.editorialTables, 5, "staging_editorial_table_count_mismatch");
  assert.equal(totalEditorialRows(before), 0, "staging_editorial_rows_not_empty");
  assert.equal(sumRolePrivileges(security.table.PUBLIC), 0, "staging_public_table_privileges_unexpected");
  assert.equal(sumRolePrivileges(security.table.anon), 35, "staging_anon_table_privileges_not_as_expected");
  assert.equal(sumRolePrivileges(security.table.authenticated), 35, "staging_authenticated_table_privileges_not_as_expected");
  assert.equal(security.rlsEnabled, 0, "staging_rls_already_enabled");
  assert.equal(security.policyCount, 0, "staging_policies_unexpected");
  assert.equal(security.postgrestRisk, "POTENTIALLY_WRITABLE", "staging_preguard_postgrest_risk_mismatch");
}

function assertPostMigrationState(before: Snapshot, after: Snapshot, security: PrivilegeSummary) {
  assert.equal(after.migrationRows, 6, "staging_applied_after_migration_mismatch");
  assert.equal(after.failedMigrations, 0, "staging_failed_after_migration");
  assert.equal(after.pendingMigrations, 0, "staging_pending_after_migration");
  assert.equal(after.editorialTables, 5, "staging_editorial_tables_after_migration_mismatch");
  assert.equal(totalEditorialRows(after), 0, "staging_editorial_rows_after_migration_not_empty");
  assertLegacyStable(before, after);
  assert.notEqual(after.editorialAclFingerprint, before.editorialAclFingerprint, "staging_editorial_acl_fingerprint_should_change");
  assert.notEqual(after.editorialRlsFingerprint, before.editorialRlsFingerprint, "staging_editorial_rls_fingerprint_should_change");
  assert.notEqual(after.defaultAclFingerprint, before.defaultAclFingerprint, "staging_default_acl_fingerprint_should_change");
  assertHardenedSecurity(security, "staging");
}

function assertAlreadyHardenedState(snapshot: Snapshot, security: PrivilegeSummary) {
  assert.equal(snapshot.failedMigrations, 0, "staging_failed_after_migration");
  assert.equal(snapshot.editorialTables, 5, "staging_editorial_tables_after_migration_mismatch");
  assert.equal(totalEditorialRows(snapshot), 0, "staging_editorial_rows_after_migration_not_empty");
  assertHardenedSecurity(security, "staging");
}

async function runDisposableAcceptance(containerName: string, dump: DumpInfo, expected: Snapshot): Promise<DisposableResult> {
  let port: number = CONFIG.startPort;
  try {
    port = await chooseFreePort(CONFIG.startPort, CONFIG.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);
    prepareDisposable(containerName);
    restoreDump(containerName, CONFIG.dbName, dump.path, true);
    const databaseUrl = disposableUrl(port, CONFIG.dbName);
    const { PrismaClient, Prisma } = await import("@prisma/client");
    const database = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    try {
      const restored = await readSnapshot(database, Prisma);
      assert.equal(restored.migrationRows, 5, "disposable_restore_migration_count_mismatch");
      assert.equal(restored.failedMigrations, 0, "disposable_restore_failed_migration");
      assert.equal(restored.pendingMigrations, 1, "disposable_restore_pending_mismatch");
      assert.equal(restored.editorialTables, 5, "disposable_restore_editorial_tables_mismatch");
      assert.equal(totalEditorialRows(restored), 0, "disposable_restore_editorial_rows_not_empty");
      assertLegacyDataStable(expected, restored);
      seedDisposableAclRisk(containerName, CONFIG.dbName);
      const risky = await readPrivilegeSummary(database, Prisma);
      assertPreMigrationSecurityOnly(risky);

      runDisposableNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "disposable_hardening_deploy");
      const hardened = await readSnapshot(database, Prisma);
      const hardenedSecurity = await readPrivilegeSummary(database, Prisma);
      assert.equal(hardened.migrationRows, 6, "disposable_hardening_migration_count_mismatch");
      assert.equal(hardened.failedMigrations, 0, "disposable_hardening_failed_migration");
      assert.equal(hardened.pendingMigrations, 0, "disposable_hardening_pending_migration");
      assertLegacyStable(restored, hardened);
      assertHardenedSecurity(hardenedSecurity, "disposable");
      assertRoleDenials(containerName, CONFIG.dbName);
      assertFutureDefaultAcl(containerName, CONFIG.dbName);
      await runDisposableRuntimeSmoke(databaseUrl);

      const secondDeploy = runDisposableNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "disposable_hardening_second_deploy");
      assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "disposable_hardening_second_deploy_not_noop");
      const afterNoop = await readSnapshot(database, Prisma);
      assert.deepEqual(afterNoop, hardened, "disposable_hardening_noop_changed_snapshot");
      runDisposableNpx(["prisma", "validate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "disposable_hardening_validate");
      runDisposableDriftCheck(databaseUrl);
      const postDump = path.join(mkdtempSync(path.join(tmpdir(), "rasit-editorial-hardening-postdump-")), "post-hardening.dump");
      try {
        writeFileSync(postDump, pgDump(containerName, CONFIG.dbName));
        restoreDump(containerName, CONFIG.restoreDbName, postDump, false);
        const restoreUrl = disposableUrl(port, CONFIG.restoreDbName);
        const restoredAgain = await readSnapshotInContainer(containerName, CONFIG.restoreDbName);
        assert.equal(restoredAgain.migrationRows, 6, "disposable_post_restore_migration_count_mismatch");
        assert.equal(restoredAgain.failedMigrations, 0, "disposable_post_restore_failed_migration");
        assert.equal(restoredAgain.pendingMigrations, 0, "disposable_post_restore_pending_migration");
        assert.equal(restoredAgain.editorialTables, 5, "disposable_post_restore_editorial_tables_mismatch");
        assert.equal(readPrivilegeSummaryInContainer(containerName, CONFIG.restoreDbName).rlsEnabled, 5, "disposable_post_restore_rls_missing");
        await runDisposableRuntimeSmoke(restoreUrl);
      } finally {
        rmSync(path.dirname(postDump), { recursive: true, force: true });
      }
      return {
        restored,
        risky,
        hardened,
        hardenedSecurity,
        denial: { anon: "pass", authenticated: "pass" },
        runtime: "pass",
        futureDefaultAcl: "pass",
        secondDeploy: "no-op",
        drift: "zero",
        restore: "pass"
      };
    } finally {
      await database.$disconnect();
    }
  } finally {
    cleanupContainer(containerName);
  }
}

function assertPreMigrationSecurityOnly(security: PrivilegeSummary) {
  assert.equal(sumRolePrivileges(security.table.PUBLIC), 0, "disposable_public_privileges_unexpected");
  assert.equal(sumRolePrivileges(security.table.anon), 35, "disposable_anon_risk_not_reproduced");
  assert.equal(sumRolePrivileges(security.table.authenticated), 35, "disposable_authenticated_risk_not_reproduced");
  assert.equal(security.rlsEnabled, 0, "disposable_rls_unexpected_before_hardening");
  assert.equal(security.policyCount, 0, "disposable_policy_unexpected_before_hardening");
}

function assertHardenedSecurity(security: PrivilegeSummary, label: string) {
  assert.equal(sumRolePrivileges(security.table.PUBLIC), 0, `${label}_public_table_privileges_unexpected`);
  assert.equal(sumRolePrivileges(security.table.anon), 0, `${label}_anon_table_privileges_unexpected`);
  assert.equal(sumRolePrivileges(security.table.authenticated), 0, `${label}_authenticated_table_privileges_unexpected`);
  assert.equal(sumRolePrivileges(security.sequence.PUBLIC), 0, `${label}_public_sequence_privileges_unexpected`);
  assert.equal(sumRolePrivileges(security.sequence.anon), 0, `${label}_anon_sequence_privileges_unexpected`);
  assert.equal(sumRolePrivileges(security.sequence.authenticated), 0, `${label}_authenticated_sequence_privileges_unexpected`);
  assert.equal(security.rlsEnabled, 5, `${label}_rls_enabled_mismatch`);
  assert.equal(security.rlsForced, 0, `${label}_rls_forced_mismatch`);
  assert.equal(security.policyCount, 0, `${label}_policy_count_mismatch`);
  assert.equal(security.schemaUsage.PUBLIC, true, `${label}_public_schema_usage_changed`);
  assert.equal(security.schemaUsage.anon, true, `${label}_anon_schema_usage_changed`);
  assert.equal(security.schemaUsage.authenticated, true, `${label}_authenticated_schema_usage_changed`);
  assert.equal(security.schemaCreate.PUBLIC, false, `${label}_public_schema_create_unexpected`);
  assert.equal(security.schemaCreate.anon, false, `${label}_anon_schema_create_unexpected`);
  assert.equal(security.schemaCreate.authenticated, false, `${label}_authenticated_schema_create_unexpected`);
  assert.equal(security.defaultAclRisk.anon.tables + security.defaultAclRisk.anon.sequences + security.defaultAclRisk.anon.functions, 0, `${label}_anon_default_acl_risk_remaining`);
  assert.equal(security.defaultAclRisk.authenticated.tables + security.defaultAclRisk.authenticated.sequences + security.defaultAclRisk.authenticated.functions, 0, `${label}_authenticated_default_acl_risk_remaining`);
  assert.equal(security.postgrestRisk, "NOT_EXPOSED_BY_PRIVILEGE", `${label}_postgrest_risk_mismatch`);
  assert.equal(security.tableRisk, "SAFE_NO_PUBLIC_ROLE_ACCESS", `${label}_table_risk_mismatch`);
}

async function readSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    SELECT json_build_object(
      'migrationRows', (SELECT COUNT(*) FROM "_prisma_migrations"),
      'failedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL),
      'tableCount', (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'),
      'enumCount', (SELECT COUNT(*) FROM pg_type WHERE typcategory = 'E' AND typnamespace = 'public'::regnamespace),
      'foreignKeyCount', (SELECT COUNT(*) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace),
      'indexCount', (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public'),
      'userCount', (SELECT COUNT(*) FROM "User"),
      'superAdminCount', (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role"),
      'auditLogCount', (SELECT COUNT(*) FROM "AuditLog"),
      'legacyCounts', json_build_object(
        'CityServiceLanding', (SELECT COUNT(*) FROM "CityServiceLanding"),
        'ServiceArea', (SELECT COUNT(*) FROM "ServiceArea"),
        'Article', (SELECT COUNT(*) FROM "Article"),
        'FAQ', (SELECT COUNT(*) FROM "FAQ"),
        'GlossaryTerm', (SELECT COUNT(*) FROM "GlossaryTerm"),
        'KnowledgeDocument', (SELECT COUNT(*) FROM "KnowledgeDocument"),
        'ContentDraft', (SELECT COUNT(*) FROM "ContentDraft")
      ),
      'legacyFingerprint', (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, slug AS marker FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug FROM "Article"
          UNION ALL SELECT 'glossary', id, slug FROM "GlossaryTerm"
          UNION ALL SELECT 'landing', id, slug FROM "CityServiceLanding"
          UNION ALL SELECT 'knowledge', id, slug FROM "KnowledgeDocument"
        ) critical
      ),
      'legacyAclFingerprint', (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, '') || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (
          SELECT schemaname, tablename, COUNT(*) AS policy_count
          FROM pg_policies
          GROUP BY schemaname, tablename
        ) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public' AND c.relname IN ('User', 'AuditLog', 'KnowledgeDocument', 'ContentDraft', 'Article', 'ServiceArea', 'CityServiceLanding', 'FAQ', 'GlossaryTerm')
      ),
      'legacyRlsFingerprint', (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (
          SELECT schemaname, tablename, COUNT(*) AS policy_count
          FROM pg_policies
          GROUP BY schemaname, tablename
        ) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public' AND c.relname IN ('User', 'AuditLog', 'KnowledgeDocument', 'ContentDraft', 'Article', 'ServiceArea', 'CityServiceLanding', 'FAQ', 'GlossaryTerm')
      ),
      'sitemapCandidates',
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60),
      'editorialTables', (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')),
      'editorialRows', json_build_object(
        'EditorialItem', (SELECT COUNT(*) FROM "EditorialItem"),
        'EditorialRevision', (SELECT COUNT(*) FROM "EditorialRevision"),
        'EditorialApproval', (SELECT COUNT(*) FROM "EditorialApproval"),
        'EditorialPublication', (SELECT COUNT(*) FROM "EditorialPublication"),
        'EditorialTargetLink', (SELECT COUNT(*) FROM "EditorialTargetLink")
      ),
      'editorialAclFingerprint', (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ),
      'editorialRlsFingerprint', (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (
          SELECT schemaname, tablename, COUNT(*) AS policy_count
          FROM pg_policies
          GROUP BY schemaname, tablename
        ) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ),
      'schemaAclFingerprint', (
        SELECT md5(COALESCE(string_agg(n.nspname || ':' || COALESCE(n.nspacl::text, ''), '|' ORDER BY n.nspname), ''))
        FROM pg_namespace n
        WHERE n.nspname IN ('public')
      ),
      'defaultAclFingerprint', (
        SELECT md5(COALESCE(string_agg(defaclobjtype::text || ':' || COALESCE(defaclacl::text, ''), '|' ORDER BY oid), ''))
        FROM pg_default_acl
      ),
      'sequencePrivilegeFingerprint', (
        SELECT md5(COALESCE(string_agg(COALESCE(c.relname, '') || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'S'
      )
    ) AS snapshot
  `);
  const parsed = extractSnapshot(rows);
  return { ...parsed, pendingMigrations: localPostgresMigrations().length - parsed.migrationRows };
}

function extractSnapshot(rows: Array<Record<string, unknown>>): Omit<Snapshot, "pendingMigrations"> {
  const source = rows[0]?.snapshot;
  assert.ok(isRecord(source), "snapshot_missing");
  return {
    migrationRows: numberField(source, "migrationRows"),
    failedMigrations: numberField(source, "failedMigrations"),
    tableCount: numberField(source, "tableCount"),
    enumCount: numberField(source, "enumCount"),
    foreignKeyCount: numberField(source, "foreignKeyCount"),
    indexCount: numberField(source, "indexCount"),
    userCount: numberField(source, "userCount"),
    superAdminCount: numberField(source, "superAdminCount"),
    auditLogCount: numberField(source, "auditLogCount"),
    legacyCounts: numberRecordField(source, "legacyCounts"),
    legacyFingerprint: stringField(source, "legacyFingerprint"),
    legacyAclFingerprint: stringField(source, "legacyAclFingerprint"),
    legacyRlsFingerprint: stringField(source, "legacyRlsFingerprint"),
    sitemapCandidates: numberField(source, "sitemapCandidates"),
    editorialTables: numberField(source, "editorialTables"),
    editorialRows: editorialRowsField(source, "editorialRows"),
    editorialAclFingerprint: stringField(source, "editorialAclFingerprint"),
    editorialRlsFingerprint: stringField(source, "editorialRlsFingerprint"),
    schemaAclFingerprint: stringField(source, "schemaAclFingerprint"),
    defaultAclFingerprint: stringField(source, "defaultAclFingerprint"),
    sequencePrivilegeFingerprint: stringField(source, "sequencePrivilegeFingerprint")
  };
}

async function readPrivilegeSummary(prisma: QueryClient, Prisma: PrismaSql): Promise<PrivilegeSummary> {
  const table = await readTablePrivileges(prisma, Prisma);
  const sequence = await readSequencePrivileges(prisma, Prisma);
  const schemaUsage = await readSchemaPrivilege(prisma, Prisma, "USAGE");
  const schemaCreate = await readSchemaPrivilege(prisma, Prisma, "CREATE");
  const rls = await readRls(prisma, Prisma);
  const defaultAclRisk = await readDefaultAclRisk(prisma, Prisma);
  const defaultAclResidualGrants = await readDefaultAclResidualGrants(prisma, Prisma);
  const writeRows = sumRolePrivileges(table.anon) + sumRolePrivileges(table.authenticated);
  return {
    table,
    sequence,
    schemaUsage,
    schemaCreate,
    rlsEnabled: rls.enabled,
    rlsForced: rls.forced,
    policyCount: rls.policies,
    defaultAclRisk,
    defaultAclResidualGrants,
    postgrestRisk: writeRows > 0 ? "POTENTIALLY_WRITABLE" : "NOT_EXPOSED_BY_PRIVILEGE",
    tableRisk: writeRows > 0 ? "CRITICAL_DIRECT_WRITE" : "SAFE_NO_PUBLIC_ROLE_ACCESS"
  };
}

async function readTablePrivileges(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ role_name: RoleName; privilege_type: TablePrivilege; count: bigint }>>(Prisma.sql`
    WITH roles(role_name) AS (VALUES ('PUBLIC'), ('anon'), ('authenticated')),
    privileges(privilege_type) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')),
    tables(table_name) AS (VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink'))
    SELECT r.role_name, p.privilege_type, COUNT(*) FILTER (
      WHERE CASE
        WHEN r.role_name = 'PUBLIC' THEN EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN aclexplode(c.relacl) acl
          WHERE n.nspname = 'public' AND c.relname = t.table_name AND acl.grantee = 0 AND acl.privilege_type = p.privilege_type
        )
        ELSE has_table_privilege(r.role_name, format('%I.%I', 'public', t.table_name), p.privilege_type)
      END
    ) AS count
    FROM roles r CROSS JOIN privileges p CROSS JOIN tables t
    GROUP BY r.role_name, p.privilege_type
  `);
  return matrixFromRows(TABLE_PRIVILEGES, rows);
}

async function readSequencePrivileges(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ role_name: RoleName; privilege_type: SequencePrivilege; count: bigint }>>(Prisma.sql`
    WITH roles(role_name) AS (VALUES ('PUBLIC'), ('anon'), ('authenticated')),
    privileges(privilege_type) AS (VALUES ('USAGE'), ('SELECT'), ('UPDATE')),
    sequences(sequence_name) AS (
      SELECT seq.relname
      FROM pg_class tbl
      JOIN pg_namespace tbl_ns ON tbl_ns.oid = tbl.relnamespace AND tbl_ns.nspname = 'public'
      JOIN pg_depend dep ON dep.refobjid = tbl.oid
      JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
      JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace AND seq_ns.nspname = 'public'
      WHERE tbl.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
    )
    SELECT r.role_name, p.privilege_type, COUNT(*) FILTER (
      WHERE CASE
        WHEN s.sequence_name IS NULL THEN false
        WHEN r.role_name = 'PUBLIC' THEN false
        ELSE has_sequence_privilege(r.role_name, format('%I.%I', 'public', s.sequence_name), p.privilege_type)
      END
    ) AS count
    FROM roles r CROSS JOIN privileges p LEFT JOIN sequences s ON true
    GROUP BY r.role_name, p.privilege_type
  `);
  return matrixFromRows(SEQUENCE_PRIVILEGES, rows);
}

async function readSchemaPrivilege(prisma: QueryClient, Prisma: PrismaSql, privilege: "USAGE" | "CREATE") {
  const rows = await prisma.$queryRaw<Array<{ public_privilege: boolean; anon_privilege: boolean; authenticated_privilege: boolean }>>(Prisma.sql`
    SELECT
      EXISTS (SELECT 1 FROM pg_namespace n CROSS JOIN aclexplode(n.nspacl) acl WHERE n.nspname = 'public' AND acl.grantee = 0 AND acl.privilege_type = ${privilege}) AS public_privilege,
      has_schema_privilege('anon', 'public', ${privilege}) AS anon_privilege,
      has_schema_privilege('authenticated', 'public', ${privilege}) AS authenticated_privilege
  `);
  const row = rows[0];
  assert.ok(row, "schema_privilege_missing");
  return { PUBLIC: row.public_privilege, anon: row.anon_privilege, authenticated: row.authenticated_privilege };
}

async function readRls(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ enabled: bigint; forced: bigint; policies: bigint }>>(Prisma.sql`
    SELECT
      COUNT(*) FILTER (WHERE c.relrowsecurity) AS enabled,
      COUNT(*) FILTER (WHERE c.relforcerowsecurity) AS forced,
      COALESCE(SUM(p.policy_count), 0) AS policies
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN (
      SELECT schemaname, tablename, COUNT(*) AS policy_count
      FROM pg_policies
      GROUP BY schemaname, tablename
    ) p ON p.schemaname = n.nspname AND p.tablename = c.relname
    WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
  `);
  const row = rows[0];
  assert.ok(row, "rls_summary_missing");
  return { enabled: Number(row.enabled), forced: Number(row.forced), policies: Number(row.policies) };
}

async function readDefaultAclRisk(prisma: QueryClient, Prisma: PrismaSql): Promise<PrivilegeSummary["defaultAclRisk"]> {
  const rows = await prisma.$queryRaw<Array<{ role_name: RoleName; tables: bigint; sequences: bigint; functions: bigint }>>(Prisma.sql`
    WITH current_owner(role_oid) AS (
      SELECT current_user::regrole::oid
    ),
    roles(role_name, role_oid) AS (
      SELECT 'PUBLIC', 0::oid
      UNION ALL SELECT rolname, oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
    )
    SELECT
      r.role_name,
      COUNT(*) FILTER (WHERE d.defaclobjtype = 'r' AND acl.grantee IS NOT NULL) AS tables,
      COUNT(*) FILTER (WHERE d.defaclobjtype = 'S' AND acl.grantee IS NOT NULL) AS sequences,
      COUNT(*) FILTER (WHERE d.defaclobjtype = 'f' AND acl.grantee IS NOT NULL) AS functions
    FROM roles r
    LEFT JOIN pg_default_acl d ON d.defaclrole = (SELECT role_oid FROM current_owner)
      AND (
        d.defaclnamespace = 'public'::regnamespace
        OR (d.defaclnamespace = 0::oid AND d.defaclobjtype = 'f')
      )
    LEFT JOIN LATERAL aclexplode(d.defaclacl) acl ON acl.grantee = r.role_oid
    GROUP BY r.role_name
  `);
  const result: PrivilegeSummary["defaultAclRisk"] = {
    PUBLIC: { tables: 0, sequences: 0, functions: 0 },
    anon: { tables: 0, sequences: 0, functions: 0 },
    authenticated: { tables: 0, sequences: 0, functions: 0 }
  };
  for (const row of rows) result[row.role_name] = { tables: Number(row.tables), sequences: Number(row.sequences), functions: Number(row.functions) };
  return result;
}

async function readDefaultAclResidualGrants(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    WITH current_owner(role_oid) AS (
      SELECT current_user::regrole::oid
    )
    SELECT COUNT(*) AS count
    FROM pg_default_acl d
    JOIN LATERAL aclexplode(d.defaclacl) acl ON true
    JOIN pg_roles r ON r.oid = acl.grantee
    LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
    WHERE r.rolname IN ('anon', 'authenticated')
      AND NOT (
        d.defaclrole = (SELECT role_oid FROM current_owner)
        AND (
          d.defaclnamespace = 'public'::regnamespace
          OR (d.defaclnamespace = 0::oid AND d.defaclobjtype = 'f')
        )
      )
  `);
  return Number(rows[0]?.count ?? 0);
}

async function readPostgresMajor(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

async function runReadonlyRuntimeSmoke(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ migration_rows: bigint; editorial_rows: bigint }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE migration_name = '20260718010000_harden_editorial_privileges') AS migration_rows,
      (SELECT COUNT(*) FROM "EditorialItem") +
      (SELECT COUNT(*) FROM "EditorialRevision") +
      (SELECT COUNT(*) FROM "EditorialApproval") +
      (SELECT COUNT(*) FROM "EditorialPublication") +
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS editorial_rows
  `);
  assert.equal(Number(rows[0]?.migration_rows ?? -1), 1, "readonly_runtime_migration_metadata_missing");
  assert.equal(Number(rows[0]?.editorial_rows ?? -1), 0, "readonly_runtime_editorial_rows_not_empty");
  await import("../lib/editorial/persistence-service");
  await import("../lib/editorial/publication-gate");
  await import("../lib/editorial/persistence-mapping");
}

function runFreshPgDump(env: Env): DumpInfo {
  mkdirSync(STATE_DIR, { recursive: true });
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const port = directUrl.port || "5432";
  const password = decodeURIComponent(directUrl.password);
  const username = decodeURIComponent(directUrl.username);
  const database = databaseName(directUrl);
  const createdAt = new Date().toISOString();
  const dumpName = `rollback-hardening-${createdAt.replace(/[:.]/g, "")}-${randomBytes(3).toString("hex")}.dump`;
  const dumpPath = path.join(STATE_DIR, dumpName);
  const pgpass = `${directUrl.hostname}:${port}:${database}:${username}:${password}\n`;
  const result = runCommand("docker", [
    "run", "--rm", "-i", "--name", `editorial-hardening-pgdump-${randomBytes(4).toString("hex")}`,
    "--env", "PGHOST", "--env", "PGPORT", "--env", "PGDATABASE", "--env", "PGUSER", "--env", "PGSSLMODE", "--env", "PGPASSFILE",
    "-v", `${path.resolve(STATE_DIR)}:/dump`,
    CONFIG.image,
    "sh", "-lc", `umask 077; cat > /tmp/pgpass; PGPASSFILE=/tmp/pgpass pg_dump --format=custom --schema=public --exclude-extension=supabase_vault --exclude-schema=vault --no-owner --no-acl --file /dump/${dumpName}`
  ], {
    label: "staging_hardening_pg_dump",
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
  assert.equal(result.status, 0, "staging_hardening_pg_dump_failed");
  const bytes = statSync(dumpPath).size;
  assert.ok(bytes > 0, "staging_hardening_dump_empty");
  return { path: dumpPath, sha256: fileSha256(dumpPath), bytes, createdAt };
}

function findExistingPreHardeningDump(): DumpInfo {
  assert.ok(existsSync(STATE_DIR), "pre_hardening_dump_state_dir_missing");
  const dumpFiles = readdirSync(STATE_DIR)
    .filter((name) => /^rollback-hardening-.+\.dump$/.test(name))
    .map((name) => {
      const dumpPath = path.join(STATE_DIR, name);
      const stats = statSync(dumpPath);
      return { path: dumpPath, stats };
    })
    .filter((entry) => entry.stats.isFile() && entry.stats.size > 0)
    .sort((left, right) => right.stats.mtimeMs - left.stats.mtimeMs);
  const latest = dumpFiles[0];
  assert.ok(latest, "pre_hardening_dump_missing");
  return {
    path: latest.path,
    sha256: fileSha256(latest.path),
    bytes: latest.stats.size,
    createdAt: latest.stats.mtime.toISOString()
  };
}

function assertFreshDump(dump: DumpInfo) {
  assert.ok(existsSync(dump.path), "fresh_dump_missing");
  assert.ok(dump.path.startsWith(STATE_DIR), "fresh_dump_path_outside_state_dir");
  const ignored = runCommand("git", ["check-ignore", "-v", dump.path], { label: "fresh_dump_git_ignore", env: {}, secrets: [] });
  assert.equal(ignored.status, 0, "fresh_dump_must_be_gitignored");
}

function prepareDisposable(containerName: string) {
  runPsql(containerName, CONFIG.dbName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
  runPsql(containerName, CONFIG.dbName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  runPsql(containerName, CONFIG.dbName, `GRANT anon TO "${CONFIG.dbUser}"; GRANT authenticated TO "${CONFIG.dbUser}"`);
  runPsql(containerName, CONFIG.dbName, "DROP SCHEMA IF EXISTS public CASCADE");
}

function seedDisposableAclRisk(containerName: string, databaseName: string) {
  const tableSql = EDITORIAL_TABLES.flatMap((table) => [
    `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE "${table}" TO anon`,
    `GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE "${table}" TO authenticated`
  ]);
  runPsql(containerName, databaseName, [
    "GRANT USAGE ON SCHEMA public TO PUBLIC",
    ...tableSql,
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO anon",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO authenticated",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO anon",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO authenticated",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO authenticated"
  ].join("; "));
}

function assertRoleDenials(containerName: string, databaseName: string) {
  for (const role of ["anon", "authenticated"] as const) {
    for (const statement of [
      `SET ROLE ${role}; SELECT COUNT(*) FROM "EditorialItem";`,
      `SET ROLE ${role}; INSERT INTO "EditorialItem" ("id", "contentFamily", "updatedAt") VALUES ('denied_${role}', 'ARTICLE', CURRENT_TIMESTAMP);`,
      `SET ROLE ${role}; UPDATE "EditorialItem" SET "version" = "version" WHERE false;`,
      `SET ROLE ${role}; DELETE FROM "EditorialItem" WHERE false;`,
      `SET ROLE ${role}; TRUNCATE TABLE "EditorialItem";`
    ]) {
      assert.notEqual(runPsql(containerName, databaseName, statement, true).status, 0, `${role}_statement_should_be_denied`);
    }
    assert.equal(numberSql(containerName, databaseName, `SELECT CASE WHEN has_table_privilege('${role}', 'public."EditorialItem"', 'REFERENCES') THEN 1 ELSE 0 END`), 0, `${role}_references_should_be_denied`);
    assert.equal(numberSql(containerName, databaseName, `SELECT CASE WHEN has_table_privilege('${role}', 'public."EditorialItem"', 'TRIGGER') THEN 1 ELSE 0 END`), 0, `${role}_trigger_should_be_denied`);
  }
}

function assertFutureDefaultAcl(containerName: string, databaseName: string) {
  runPsql(containerName, databaseName, [
    "DROP TABLE IF EXISTS future_editorial_acl_table",
    "DROP SEQUENCE IF EXISTS future_editorial_acl_sequence",
    "DROP FUNCTION IF EXISTS future_editorial_acl_function()",
    "CREATE TABLE future_editorial_acl_table (id text PRIMARY KEY)",
    "CREATE SEQUENCE future_editorial_acl_sequence",
    "CREATE FUNCTION future_editorial_acl_function() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$"
  ].join("; "));
  for (const role of ["anon", "authenticated"] as const) {
    assert.equal(numberSql(containerName, databaseName, `SELECT CASE WHEN has_table_privilege('${role}', 'public.future_editorial_acl_table', 'SELECT') THEN 1 ELSE 0 END`), 0, `${role}_future_table_select_unexpected`);
    assert.equal(numberSql(containerName, databaseName, `SELECT CASE WHEN has_sequence_privilege('${role}', 'public.future_editorial_acl_sequence', 'USAGE') THEN 1 ELSE 0 END`), 0, `${role}_future_sequence_usage_unexpected`);
    assert.equal(numberSql(containerName, databaseName, `SELECT CASE WHEN has_function_privilege('${role}', 'public.future_editorial_acl_function()', 'EXECUTE') THEN 1 ELSE 0 END`), 0, `${role}_future_function_execute_unexpected`);
  }
  runPsql(containerName, databaseName, "DROP TABLE future_editorial_acl_table; DROP SEQUENCE future_editorial_acl_sequence; DROP FUNCTION future_editorial_acl_function()");
}

async function runDisposableRuntimeSmoke(databaseUrl: string) {
  const smokeRoot = mkdtempSync(path.join(process.cwd(), "var", "editorial-security-runtime-smoke-"));
  const smokeScript = path.join(smokeRoot, "runtime-smoke.ts");
  writeFileSync(smokeScript, runtimeSmokeSource(pathToFileURL(path.join(process.cwd(), "lib", "editorial", "persistence-service.ts")).href));
  try {
    const result = runCommand(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), smokeScript], {
      label: "disposable_runtime_smoke",
      allowFailure: true,
      env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
      secrets: [databaseUrl]
    });
    assert.equal(result.status, 0, `disposable_runtime_smoke_failed:${result.stdout}${result.stderr}`);
  } finally {
    rmSync(smokeRoot, { recursive: true, force: true });
  }
}

function runtimeSmokeSource(serviceModuleUrl: string) {
  return `
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { PrismaClient, Role } from "@prisma/client";
import { createEditorialPersistenceService } from ${JSON.stringify(serviceModuleUrl)};

function gate(contentFamily: "ARTICLE") {
  return {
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
    contentFamily,
    publicVisibilityAllowed: true
  };
}

async function main() {
  const database = new PrismaClient();
  const marker = "security_hardening_" + randomBytes(4).toString("hex");
  try {
    const service = createEditorialPersistenceService(database);
    await database.user.createMany({
      data: [
        { id: marker + "_admin", email: marker + ".admin@example.test", role: Role.SUPER_ADMIN, name: "Security Hardening Admin" },
        { id: marker + "_editor", email: marker + ".editor@example.test", role: Role.EDITOR, name: "Security Hardening Editor" },
        { id: marker + "_lawyer", email: marker + ".lawyer@example.test", role: Role.LAWYER, name: "Security Hardening Lawyer" }
      ]
    });
    const article = await database.article.create({ data: { id: marker + "_article", title: "Security hardening smoke", slug: marker + "-article", excerpt: "Smoke", content: "Synthetic content.", category: "Smoke" } });
    const initial = await service.createEditorialItemWithInitialRevision({
      contentFamily: "ARTICLE",
      target: { contentFamily: "ARTICLE", articleId: article.id },
      expectedTargetFamily: "ARTICLE",
      initialStatus: "IN_REVIEW",
      sourceType: "HUMAN",
      title: "Security hardening smoke",
      content: "Synthetic content.",
      contentHash: marker + "_hash_v1",
      contentScore: 80,
      uniquenessScore: 70,
      actorUserId: marker + "_editor",
      publicVisibilityAllowed: true
    });
    const approved = await service.approveEditorialRevision({
      editorialItemId: initial.editorialItemId,
      revisionId: initial.revisionId ?? "",
      approvedByUserId: marker + "_lawyer",
      expectedItemVersion: initial.version
    });
    await service.publishEditorialRevision({
      editorialItemId: initial.editorialItemId,
      revisionId: initial.revisionId ?? "",
      actorUserId: marker + "_admin",
      expectedItemVersion: approved.version,
      publicationGateInput: gate("ARTICLE")
    });
    await assert.rejects(
      () => database.$transaction(async (transaction) => {
        await transaction.editorialItem.create({ data: { id: marker + "_rollback", contentFamily: "FAQ" } });
        throw new Error("security_hardening_rollback");
      }),
      /security_hardening_rollback/
    );
    assert.equal(await database.editorialItem.count({ where: { id: marker + "_rollback" } }), 0, "runtime_rollback_failed");
    assert.ok(await database.auditLog.count({ where: { entityId: initial.editorialItemId } }) > 0, "runtime_audit_write_missing");
    await database.$transaction(async (transaction) => {
      await transaction.auditLog.deleteMany({ where: { entityId: initial.editorialItemId } });
      await transaction.editorialPublication.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
      await transaction.editorialApproval.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
      await transaction.editorialTargetLink.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
      await transaction.editorialRevision.deleteMany({ where: { editorialItemId: initial.editorialItemId } });
      await transaction.editorialItem.deleteMany({ where: { id: initial.editorialItemId } });
      await transaction.article.deleteMany({ where: { id: article.id } });
      await transaction.user.deleteMany({ where: { id: { startsWith: marker } } });
    });
  } finally {
    await database.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "runtime_smoke_failed");
  process.exitCode = 1;
});
`;
}

function runRealMigrationDeploy(env: Env) {
  return runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], { ...env, DATABASE_URL: env.DIRECT_URL, DIRECT_URL: env.DIRECT_URL }, "staging_hardening_migrate_deploy");
}

function runRealDriftCheck(env: Env) {
  const result = runNpx(["prisma", "migrate", "diff", "--from-schema-datasource", "prisma/postgresql/schema.prisma", "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"], { ...env, DATABASE_URL: env.DIRECT_URL, DIRECT_URL: env.DIRECT_URL }, "staging_hardening_drift_check", true);
  assert.equal(result.status, 0, "staging_hardening_drift_detected");
}

function runDisposableDriftCheck(databaseUrl: string) {
  const result = runDisposableNpx(["prisma", "migrate", "diff", "--from-url", databaseUrl, "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"], databaseUrl, "disposable_hardening_drift_check", true);
  assert.equal(result.status, 0, "disposable_hardening_drift_detected");
}

function runDisposableNpx(args: string[], databaseUrl: string, label: string, allowFailure = false) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    allowFailure,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
    secrets: [databaseUrl, CONFIG.dbPassword]
  });
}

function runNpx(args: string[], env: Record<string, string | undefined>, label: string, allowFailure = false) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    allowFailure,
    env,
    secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_PROJECT_REF]
  });
}

function startPostgres(containerName: string, port: number) {
  const result = runCommand("docker", [
    "run", "-d", "--name", containerName,
    "-e", `POSTGRES_USER=${CONFIG.dbUser}`,
    "-e", `POSTGRES_PASSWORD=${CONFIG.dbPassword}`,
    "-e", `POSTGRES_DB=${CONFIG.dbName}`,
    "-p", `127.0.0.1:${port}:5432`,
    CONFIG.image
  ], { label: "disposable_postgres_start", env: {}, secrets: [CONFIG.dbPassword] });
  assert.equal(result.status, 0, "disposable_postgres_start_failed");
}

async function waitForPostgres(containerName: string) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const ready = runCommand("docker", ["exec", containerName, "pg_isready", "-U", CONFIG.dbUser, "-d", CONFIG.dbName], { label: "disposable_pg_isready", env: {}, secrets: [], allowFailure: true });
    if (ready.status === 0 && runPsql(containerName, CONFIG.dbName, "SELECT 1", true).status === 0) return;
    await delay(1_500);
  }
  throw new Error("disposable_postgres_not_ready");
}

function restoreDump(containerName: string, databaseName: string, dumpPath: string, dropPublicBeforeRestore: boolean) {
  if (databaseName !== CONFIG.dbName) {
    runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-U", CONFIG.dbUser, databaseName], { label: "drop_restore_database", env: {}, secrets: [], allowFailure: true });
    runCommand("docker", ["exec", "-i", containerName, "createdb", "-U", CONFIG.dbUser, databaseName], { label: "create_restore_database", env: {}, secrets: [] });
  }
  runPsql(containerName, databaseName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  runPsql(containerName, databaseName, `GRANT anon TO "${CONFIG.dbUser}"; GRANT authenticated TO "${CONFIG.dbUser}"`);
  if (dropPublicBeforeRestore) runPsql(containerName, databaseName, "DROP SCHEMA IF EXISTS public CASCADE");
  const result = runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "-U", CONFIG.dbUser, "-d", databaseName], {
    label: "disposable_pg_restore",
    input: readFileSync(dumpPath),
    env: {},
    secrets: []
  });
  assert.equal(result.status, 0, "disposable_pg_restore_failed");
}

function pgDump(containerName: string, databaseName: string) {
  return runCommandBuffer("docker", ["exec", "-i", containerName, "pg_dump", "--format=custom", "--no-owner", "-U", CONFIG.dbUser, databaseName], { label: "disposable_pg_dump" });
}

async function readSnapshotInContainer(containerName: string, databaseName: string) {
  const source = runPsql(containerName, databaseName, snapshotJsonSql()).stdout.trim();
  return { ...parseSnapshotJson(source), pendingMigrations: localPostgresMigrations().length - parseSnapshotJson(source).migrationRows };
}

function readPrivilegeSummaryInContainer(containerName: string, databaseName: string) {
  return {
    table: readTablePrivilegesInContainer(containerName, databaseName),
    sequence: readSequencePrivilegesInContainer(containerName, databaseName),
    schemaUsage: readSchemaPrivilegeInContainer(containerName, databaseName, "USAGE"),
    schemaCreate: readSchemaPrivilegeInContainer(containerName, databaseName, "CREATE"),
    rlsEnabled: numberSql(containerName, databaseName, rlsNumberSql("enabled")),
    rlsForced: numberSql(containerName, databaseName, rlsNumberSql("forced")),
    policyCount: numberSql(containerName, databaseName, rlsNumberSql("policies")),
    defaultAclRisk: readDefaultAclRiskInContainer(containerName, databaseName),
    defaultAclResidualGrants: 0,
    postgrestRisk: "NOT_EXPOSED_BY_PRIVILEGE",
    tableRisk: "SAFE_NO_PUBLIC_ROLE_ACCESS"
  } satisfies PrivilegeSummary;
}

function readTablePrivilegesInContainer(containerName: string, databaseName: string) {
  const result = emptyPrivilegeMatrix(TABLE_PRIVILEGES);
  for (const role of ROLES) {
    for (const privilege of TABLE_PRIVILEGES) {
      result[role][privilege] = numberSql(containerName, databaseName, tablePrivilegeSql(role, privilege));
    }
  }
  return result;
}

function readSequencePrivilegesInContainer(containerName: string, databaseName: string) {
  const result = emptyPrivilegeMatrix(SEQUENCE_PRIVILEGES);
  for (const role of ROLES) {
    for (const privilege of SEQUENCE_PRIVILEGES) {
      result[role][privilege] = numberSql(containerName, databaseName, sequencePrivilegeSql(role, privilege));
    }
  }
  return result;
}

function readSchemaPrivilegeInContainer(containerName: string, databaseName: string, privilege: "USAGE" | "CREATE") {
  return {
    PUBLIC: numberSql(containerName, databaseName, `SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_namespace n CROSS JOIN aclexplode(n.nspacl) acl WHERE n.nspname = 'public' AND acl.grantee = 0 AND acl.privilege_type = '${privilege}') THEN 1 ELSE 0 END`) === 1,
    anon: numberSql(containerName, databaseName, `SELECT CASE WHEN has_schema_privilege('anon', 'public', '${privilege}') THEN 1 ELSE 0 END`) === 1,
    authenticated: numberSql(containerName, databaseName, `SELECT CASE WHEN has_schema_privilege('authenticated', 'public', '${privilege}') THEN 1 ELSE 0 END`) === 1
  };
}

function readDefaultAclRiskInContainer(containerName: string, databaseName: string): PrivilegeSummary["defaultAclRisk"] {
  return {
    PUBLIC: { tables: 0, sequences: 0, functions: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl WHERE d.defaclobjtype = 'f' AND acl.grantee = 0") },
    anon: {
      tables: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'r' AND r.rolname = 'anon'"),
      sequences: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'S' AND r.rolname = 'anon'"),
      functions: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'f' AND r.rolname = 'anon'")
    },
    authenticated: {
      tables: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'r' AND r.rolname = 'authenticated'"),
      sequences: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'S' AND r.rolname = 'authenticated'"),
      functions: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'f' AND r.rolname = 'authenticated'")
    }
  };
}

function runPsql(containerName: string, databaseName: string, sql: string, allowFailure = false) {
  return runCommand("docker", ["exec", "-i", containerName, "psql", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", CONFIG.dbUser, "-d", databaseName, "-c", sql], {
    label: "disposable_psql",
    allowFailure,
    env: {},
    secrets: [CONFIG.dbPassword]
  });
}

function numberSql(containerName: string, databaseName: string, sql: string) {
  return Number(runPsql(containerName, databaseName, sql).stdout.trim());
}

function matrixFromRows<T extends string>(privileges: readonly T[], rows: Array<{ role_name: RoleName; privilege_type: T; count: bigint }>): Record<RoleName, Record<T, number>> {
  const result = emptyPrivilegeMatrix(privileges);
  for (const row of rows) result[row.role_name][row.privilege_type] = Number(row.count);
  return result;
}

function emptyPrivilegeMatrix<T extends string>(privileges: readonly T[]): Record<RoleName, Record<T, number>> {
  const result: Record<RoleName, Record<T, number>> = {
    PUBLIC: Object.fromEntries(privileges.map((privilege) => [privilege, 0])) as Record<T, number>,
    anon: Object.fromEntries(privileges.map((privilege) => [privilege, 0])) as Record<T, number>,
    authenticated: Object.fromEntries(privileges.map((privilege) => [privilege, 0])) as Record<T, number>
  };
  return result;
}

function tablePrivilegeSql(role: RoleName, privilege: TablePrivilege) {
  if (role === "PUBLIC") {
    return `WITH tables(table_name) AS (VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')) SELECT COUNT(*) FROM tables t WHERE EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN aclexplode(c.relacl) acl WHERE n.nspname = 'public' AND c.relname = t.table_name AND acl.grantee = 0 AND acl.privilege_type = '${privilege}')`;
  }
  return `WITH tables(table_name) AS (VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')) SELECT COUNT(*) FROM tables t WHERE has_table_privilege('${role}', format('%I.%I', 'public', t.table_name), '${privilege}')`;
}

function sequencePrivilegeSql(role: RoleName, privilege: SequencePrivilege) {
  if (role === "PUBLIC") return "SELECT 0";
  return `WITH sequences(sequence_name) AS (SELECT seq.relname FROM pg_class tbl JOIN pg_namespace tbl_ns ON tbl_ns.oid = tbl.relnamespace AND tbl_ns.nspname = 'public' JOIN pg_depend dep ON dep.refobjid = tbl.oid JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S' JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace AND seq_ns.nspname = 'public' WHERE tbl.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')) SELECT COUNT(*) FROM sequences s WHERE has_sequence_privilege('${role}', format('%I.%I', 'public', s.sequence_name), '${privilege}')`;
}

function rlsNumberSql(field: "enabled" | "forced" | "policies") {
  const expression = field === "enabled" ? "COUNT(*) FILTER (WHERE c.relrowsecurity)" : field === "forced" ? "COUNT(*) FILTER (WHERE c.relforcerowsecurity)" : "COALESCE(SUM(p.policy_count), 0)";
  return `SELECT ${expression} FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN (SELECT schemaname, tablename, COUNT(*) AS policy_count FROM pg_policies GROUP BY schemaname, tablename) p ON p.schemaname = n.nspname AND p.tablename = c.relname WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')`;
}

function snapshotJsonSql() {
  return `
    SELECT json_build_object(
      'migrationRows', (SELECT COUNT(*) FROM "_prisma_migrations"),
      'failedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL),
      'tableCount', (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'),
      'enumCount', (SELECT COUNT(*) FROM pg_type WHERE typcategory = 'E' AND typnamespace = 'public'::regnamespace),
      'foreignKeyCount', (SELECT COUNT(*) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace),
      'indexCount', (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public'),
      'userCount', (SELECT COUNT(*) FROM "User"),
      'superAdminCount', (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role"),
      'auditLogCount', (SELECT COUNT(*) FROM "AuditLog"),
      'legacyCounts', json_build_object('CityServiceLanding', (SELECT COUNT(*) FROM "CityServiceLanding"), 'ServiceArea', (SELECT COUNT(*) FROM "ServiceArea"), 'Article', (SELECT COUNT(*) FROM "Article"), 'FAQ', (SELECT COUNT(*) FROM "FAQ"), 'GlossaryTerm', (SELECT COUNT(*) FROM "GlossaryTerm"), 'KnowledgeDocument', (SELECT COUNT(*) FROM "KnowledgeDocument"), 'ContentDraft', (SELECT COUNT(*) FROM "ContentDraft")),
      'legacyFingerprint', (SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), '')) FROM (SELECT 'service' AS kind, id, slug AS marker FROM "ServiceArea" UNION ALL SELECT 'article', id, slug FROM "Article" UNION ALL SELECT 'glossary', id, slug FROM "GlossaryTerm" UNION ALL SELECT 'landing', id, slug FROM "CityServiceLanding" UNION ALL SELECT 'knowledge', id, slug FROM "KnowledgeDocument") critical),
      'legacyAclFingerprint', '',
      'legacyRlsFingerprint', '',
      'sitemapCandidates', (SELECT COUNT(*) FROM "Article" WHERE "isPublished") + (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") + (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") + (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60),
      'editorialTables', (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')),
      'editorialRows', json_build_object('EditorialItem', (SELECT COUNT(*) FROM "EditorialItem"), 'EditorialRevision', (SELECT COUNT(*) FROM "EditorialRevision"), 'EditorialApproval', (SELECT COUNT(*) FROM "EditorialApproval"), 'EditorialPublication', (SELECT COUNT(*) FROM "EditorialPublication"), 'EditorialTargetLink', (SELECT COUNT(*) FROM "EditorialTargetLink")),
      'editorialAclFingerprint', '',
      'editorialRlsFingerprint', '',
      'schemaAclFingerprint', '',
      'defaultAclFingerprint', '',
      'sequencePrivilegeFingerprint', ''
    )::text
  `;
}

function parseSnapshotJson(source: string): Omit<Snapshot, "pendingMigrations"> {
  const parsed: unknown = JSON.parse(source);
  assert.ok(isRecord(parsed), "snapshot_json_invalid");
  return {
    migrationRows: numberField(parsed, "migrationRows"),
    failedMigrations: numberField(parsed, "failedMigrations"),
    tableCount: numberField(parsed, "tableCount"),
    enumCount: numberField(parsed, "enumCount"),
    foreignKeyCount: numberField(parsed, "foreignKeyCount"),
    indexCount: numberField(parsed, "indexCount"),
    userCount: numberField(parsed, "userCount"),
    superAdminCount: numberField(parsed, "superAdminCount"),
    auditLogCount: numberField(parsed, "auditLogCount"),
    legacyCounts: numberRecordField(parsed, "legacyCounts"),
    legacyFingerprint: stringField(parsed, "legacyFingerprint"),
    legacyAclFingerprint: stringField(parsed, "legacyAclFingerprint"),
    legacyRlsFingerprint: stringField(parsed, "legacyRlsFingerprint"),
    sitemapCandidates: numberField(parsed, "sitemapCandidates"),
    editorialTables: numberField(parsed, "editorialTables"),
    editorialRows: editorialRowsField(parsed, "editorialRows"),
    editorialAclFingerprint: stringField(parsed, "editorialAclFingerprint"),
    editorialRlsFingerprint: stringField(parsed, "editorialRlsFingerprint"),
    schemaAclFingerprint: stringField(parsed, "schemaAclFingerprint"),
    defaultAclFingerprint: stringField(parsed, "defaultAclFingerprint"),
    sequencePrivilegeFingerprint: stringField(parsed, "sequencePrivilegeFingerprint")
  };
}

function assertLegacyStable(before: Snapshot, after: Snapshot) {
  assertLegacyDataStable(before, after);
  assert.equal(after.legacyAclFingerprint, before.legacyAclFingerprint, "legacy_acl_changed");
  assert.equal(after.legacyRlsFingerprint, before.legacyRlsFingerprint, "legacy_rls_changed");
}

function assertLegacyDataStable(before: Snapshot, after: Snapshot) {
  assert.deepEqual(after.legacyCounts, before.legacyCounts, "legacy_counts_changed");
  assert.equal(after.legacyFingerprint, before.legacyFingerprint, "legacy_fingerprint_changed");
  assert.equal(after.userCount, before.userCount, "user_count_changed");
  assert.equal(after.superAdminCount, before.superAdminCount, "super_admin_count_changed");
  assert.equal(after.auditLogCount, before.auditLogCount, "audit_count_changed");
  assert.equal(after.sitemapCandidates, before.sitemapCandidates, "sitemap_candidates_changed");
}

function totalEditorialRows(snapshot: Snapshot) {
  return Object.values(snapshot.editorialRows).reduce((sum, count) => sum + count, 0);
}

function sumRolePrivileges(privileges: Record<string, number>) {
  return Object.values(privileges).reduce((sum, count) => sum + count, 0);
}

function printSafeSummary(input: {
  rolloutMode: "applied" | "already_applied";
  postgresMajor: number;
  persistenceSha256: string;
  hardeningSha256: string;
  dump: DumpInfo;
  before: Snapshot;
  beforeSecurity: PrivilegeSummary;
  disposable: DisposableResult;
  after: Snapshot;
  afterSecurity: PrivilegeSummary;
  afterNoop: Snapshot;
}) {
  console.log(JSON.stringify({
    status: "pass",
    rolloutMode: input.rolloutMode,
    target: {
      environment: "staging",
      projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
      postgresMajor: input.postgresMajor
    },
    migrations: {
      persistenceSha256: input.persistenceSha256,
      hardeningName: HARDENING_MIGRATION,
      hardeningSha256: input.hardeningSha256,
      before: { applied: input.before.migrationRows, failed: input.before.failedMigrations, pending: input.before.pendingMigrations },
      after: { applied: input.after.migrationRows, failed: input.after.failedMigrations, pending: input.after.pendingMigrations },
      secondDeploy: "no-op",
      drift: "zero"
    },
    dump: { sha256: input.dump.sha256, bytes: input.dump.bytes, createdAt: input.dump.createdAt, cleanup: "removed_on_success" },
    disposable: {
      restore: "pass",
      riskyAnonTablePrivileges: sumRolePrivileges(input.disposable.risky.table.anon),
      riskyAuthenticatedTablePrivileges: sumRolePrivileges(input.disposable.risky.table.authenticated),
      hardening: "pass",
      denial: input.disposable.denial,
      runtime: input.disposable.runtime,
      futureDefaultAcl: input.disposable.futureDefaultAcl,
      secondDeploy: input.disposable.secondDeploy,
      drift: input.disposable.drift,
      postHardeningRestore: input.disposable.restore
    },
    realStaging: {
      publicTablePrivileges: sumRolePrivileges(input.afterSecurity.table.PUBLIC),
      anonTablePrivileges: sumRolePrivileges(input.afterSecurity.table.anon),
      authenticatedTablePrivileges: sumRolePrivileges(input.afterSecurity.table.authenticated),
      publicSequencePrivileges: sumRolePrivileges(input.afterSecurity.sequence.PUBLIC),
      anonSequencePrivileges: sumRolePrivileges(input.afterSecurity.sequence.anon),
      authenticatedSequencePrivileges: sumRolePrivileges(input.afterSecurity.sequence.authenticated),
      rlsEnabled: input.afterSecurity.rlsEnabled,
      rlsForced: input.afterSecurity.rlsForced,
      policyCount: input.afterSecurity.policyCount,
      schemaUsage: input.afterSecurity.schemaUsage,
      schemaCreate: input.afterSecurity.schemaCreate,
      defaultAclRisk: input.afterSecurity.defaultAclRisk,
      outOfScopeDefaultAclGrants: input.afterSecurity.defaultAclResidualGrants,
      postgrestRisk: input.afterSecurity.postgrestRisk,
      tableRisk: input.afterSecurity.tableRisk,
      editorialRows: input.after.editorialRows,
      legacyCountsStable: JSON.stringify(input.before.legacyCounts) === JSON.stringify(input.after.legacyCounts),
      legacyFingerprintStable: input.before.legacyFingerprint === input.after.legacyFingerprint,
      legacyAclStable: input.before.legacyAclFingerprint === input.after.legacyAclFingerprint,
      legacyRlsStable: input.before.legacyRlsFingerprint === input.after.legacyRlsFingerprint,
      userStable: input.before.userCount === input.after.userCount,
      superAdminStable: input.before.superAdminCount === input.after.superAdminCount,
      auditStable: input.before.auditLogCount === input.after.auditLogCount,
      sitemapStable: input.before.sitemapCandidates === input.after.sitemapCandidates,
      readonlyRuntime: "pass"
    },
    blocked: ["backfill", "legacy_target_linking", "revision_creation", "approval_creation", "publication_creation", "production_editorial_migration"],
    untouched: ["production", "r2", "upstash", "smtp", "openai", "vercel", "dns", "saaS", "port_3010"]
  }, null, 2));
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...fileEnv, ...process.env };
  assert.equal(env.EDITORIAL_STAGING_SECURITY_HARDENING_APPROVED, "true", "editorial_staging_security_hardening_approval_required");
  assertForbiddenApprovalsAbsent(env);
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);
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

function assertForbiddenApprovalsAbsent(env: Record<string, string | undefined>) {
  for (const forbidden of [
    "EDITORIAL_STAGING_MIGRATION_APPROVED",
    "EDITORIAL_STAGING_BACKFILL_APPROVED",
    "EDITORIAL_STAGING_LEGACY_LINK_APPROVED",
    "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
    "EDITORIAL_STAGING_PUBLICATION_APPROVED",
    "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"
  ] as const) {
    assert.notEqual(env[forbidden], "true", `${forbidden.toLowerCase()}_forbidden`);
  }
}

function assertEnv(env: Record<string, string | undefined>): asserts env is Env {
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);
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

function withReadOnlyOptions(value: string) {
  const url = parsePostgresUrl(value);
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=5000");
  return url.toString();
}

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

function migrationPath(name: string) {
  return path.join(process.cwd(), "prisma", "postgresql", "migrations", name, "migration.sql");
}

function migrationChecksum(name: string) {
  return fileSha256(migrationPath(name));
}

function headMigrationChecksum(name: string) {
  const result = runCommand("git", ["show", `HEAD:prisma/postgresql/migrations/${name}/migration.sql`], { label: "git_show_migration", env: {}, secrets: [] });
  assert.equal(result.status, 0, "git_head_migration_missing");
  return createHash("sha256").update(result.stdout).digest("hex");
}

function localPostgresMigrations() {
  return readdirSync(path.join(process.cwd(), "prisma", "postgresql", "migrations"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(process.cwd(), "prisma", "postgresql", "migrations", entry.name, "migration.sql")))
    .map((entry) => entry.name)
    .sort();
}

function verifyOldRollbackDump() {
  assert.ok(existsSync(OLD_ROLLBACK_DUMP), "old_rollback_dump_missing");
  assert.equal(fileSha256(OLD_ROLLBACK_DUMP), OLD_ROLLBACK_DUMP_SHA256, "old_rollback_dump_checksum_changed");
  assert.equal(statSync(OLD_ROLLBACK_DUMP).size, OLD_ROLLBACK_DUMP_BYTES, "old_rollback_dump_size_changed");
  const ignored = runCommand("git", ["check-ignore", "-v", OLD_ROLLBACK_DUMP], { label: "old_dump_git_ignore", env: {}, secrets: [] });
  assert.equal(ignored.status, 0, "old_rollback_dump_must_be_gitignored");
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error("no_free_disposable_port");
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
  return `postgresql://${encodeURIComponent(CONFIG.dbUser)}:${encodeURIComponent(CONFIG.dbPassword)}@127.0.0.1:${port}/${databaseName}?schema=public`;
}

function fileSha256(filePath: string) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function countMatches(source: string, pattern: RegExp) {
  return Array.from(source.matchAll(pattern)).length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberField(value: Record<string, unknown>, key: string) {
  const field = value[key];
  if (typeof field !== "number") throw new Error(`number_field_invalid_${key}`);
  return field;
}

function stringField(value: Record<string, unknown>, key: string) {
  const field = value[key];
  if (typeof field !== "string") throw new Error(`string_field_invalid_${key}`);
  return field;
}

function numberRecordField(value: Record<string, unknown>, key: string) {
  const field = value[key];
  assert.ok(isRecord(field), `record_field_invalid_${key}`);
  return Object.fromEntries(Object.entries(field).map(([name, raw]) => {
    if (typeof raw !== "number") throw new Error(`record_number_invalid_${key}_${name}`);
    return [name, raw];
  }));
}

function editorialRowsField(value: Record<string, unknown>, key: string): Record<EditorialTable, number> {
  const field = numberRecordField(value, key);
  const result = {
    EditorialItem: field.EditorialItem ?? 0,
    EditorialRevision: field.EditorialRevision ?? 0,
    EditorialApproval: field.EditorialApproval ?? 0,
    EditorialPublication: field.EditorialPublication ?? 0,
    EditorialTargetLink: field.EditorialTargetLink ?? 0
  };
  return result;
}

function safeRemove(targetPath: string) {
  rmSync(targetPath, { recursive: true, force: true });
}

function cleanupContainer(containerName: string) {
  runCommand("docker", ["rm", "-f", containerName], { label: "container_cleanup", env: {}, secrets: [], allowFailure: true });
  const result = runCommand("docker", ["ps", "-a", "--filter", `name=${containerName}`, "--format", "{{.Names}}"], { label: "container_cleanup_verify", env: {}, secrets: [] });
  assert.equal(result.stdout.trim(), "", "container_cleanup_failed");
}

function restoreSqliteClient() {
  let lastOutput = "";
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
      label: "sqlite_prisma_generate",
      env: { DATABASE_URL: undefined, DIRECT_URL: undefined },
      allowFailure: true,
      secrets: []
    });
    if (result.status === 0) return;
    lastOutput = `${result.stdout}${result.stderr}`;
    sleepSync(attempt * 1_000);
  }
  throw new Error(`sqlite_prisma_generate_failed:${lastOutput}`);
}

function sleepSync(milliseconds: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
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

function runCommandBuffer(command: string, args: string[], options: { label: string }) {
  const result = spawnSync(command, args, { cwd: process.cwd(), encoding: undefined });
  if (result.error) throw new Error(`${options.label}_failed:${result.error.message}`);
  if (typeof result.status === "number" && result.status !== 0) throw new Error(`${options.label}_failed:${sanitize(result.stderr.toString("utf8"), [])}`);
  return result.stdout;
}

function assertNoSecretLeak(result: CommandResult) {
  assert.ok(!/postgres(?:ql)?:\/\/(?!\[redacted\])[^\s]+/i.test(result.stdout + result.stderr), "secret_url_leak_detected");
}

function sanitize(value: string, secrets: readonly (string | undefined)[]) {
  let clean = value.replaceAll(CONFIG.dbPassword, "[redacted-test-password]");
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  return clean
    .replace(/connection to server at "[^"]+" \([^)]+\)/gi, "connection to server at [redacted]")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message, []) : "staging_editorial_security_hardening_failed");
  process.exit(1);
});
