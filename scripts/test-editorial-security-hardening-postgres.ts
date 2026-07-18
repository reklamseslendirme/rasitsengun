import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const SOURCE_DUMP_PATH = path.join("var", "editorial-staging-migration-rollout", "rollback.dump");
const EXPECTED_SOURCE_DUMP_SHA256 = "9bdd63fa72e99c578d90cb8737bbdc257c639cac420b3b71237978df391ec554";
const EXPECTED_SOURCE_DUMP_BYTES = 137362;
const HARDENING_MIGRATION = "20260718010000_harden_editorial_privileges";
const ROLES = ["PUBLIC", "anon", "authenticated"] as const;
const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
const SEQUENCE_PRIVILEGES = ["USAGE", "SELECT", "UPDATE"] as const;
const config = {
  image: "pgvector/pgvector:pg17",
  dbName: "rasit_editorial_hardening",
  restoreDbName: "rasit_editorial_hardening_restore",
  dbUser: "editorial_hardening_user",
  dbPassword: "editorial_hardening_password_2026",
  startPort: 55740,
  endPort: 55790
} as const;

type CommandResult = { stdout: string; stderr: string; status: number | null };
type RoleName = (typeof ROLES)[number];
type TablePrivilege = (typeof TABLE_PRIVILEGES)[number];
type SequencePrivilege = (typeof SEQUENCE_PRIVILEGES)[number];
type Snapshot = {
  migrationRows: number;
  failedMigrations: number;
  editorialTables: number;
  editorialRows: number;
  users: number;
  superAdmins: number;
  auditLogs: number;
  sitemapCandidates: number;
  legacyFingerprint: string;
  legacyAclFingerprint: string;
  editorialAclFingerprint: string;
  rlsFingerprint: string;
  defaultAclFingerprint: string;
};
type PrivilegeSummary = {
  table: Record<RoleName, Record<TablePrivilege, number>>;
  sequence: Record<RoleName, Record<SequencePrivilege, number>>;
  schemaCreate: Record<RoleName, boolean>;
  schemaUsage: Record<RoleName, boolean>;
  rlsEnabled: number;
  rlsForced: number;
  policyCount: number;
  defaultAclRisk: Record<RoleName, { tables: number; sequences: number; functions: number }>;
};

async function main() {
  assertSafeAmbientEnvironment();
  const sourceBefore = verifySourceDump();
  assertNoStagingEnvUsage();
  const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-hardening-"));
  const tempDump = path.join(tempRoot, "rollback-copy.dump");
  const postDump = path.join(tempRoot, "post-hardening.dump");
  const containerName = `rasit-editorial-hardening-${randomBytes(4).toString("hex")}`;
  let port: number = config.startPort;
  let postgresClientGenerated = false;
  try {
    copyFileSync(SOURCE_DUMP_PATH, tempDump);
    assert.equal(fileSha256(tempDump), sourceBefore.sha256, "temp_dump_checksum_mismatch");
    assertCustomDumpListing(containerName, tempDump);
    port = await chooseFreePort(config.startPort, config.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);
    prepareDisposable(containerName);
    restoreDump(containerName, config.dbName, tempDump);
    seedDisposableDefaultAclRisk(containerName, config.dbName);

    const databaseUrl = disposableUrl(port, config.dbName);
    const baseline = readSnapshot(containerName, config.dbName);
    assert.equal(baseline.migrationRows, 4, "dump_baseline_migration_count_mismatch");
    assert.equal(baseline.failedMigrations, 0, "dump_baseline_failed_migration_detected");
    assert.equal(baseline.editorialTables, 0, "dump_baseline_editorial_tables_unexpected");

    const firstFiveSchema = prepareMigrationWorkspace(tempRoot, false);
    runNpx(["prisma", "migrate", "deploy", "--schema", firstFiveSchema], databaseUrl, "persistence_migration_deploy");
    const afterPersistence = readSnapshot(containerName, config.dbName);
    assert.equal(afterPersistence.migrationRows, 5, "persistence_migration_count_mismatch");
    assert.equal(afterPersistence.editorialTables, 5, "persistence_editorial_tables_missing");
    assert.equal(afterPersistence.editorialRows, 0, "persistence_editorial_rows_not_empty");
    assertLegacyStable(baseline, afterPersistence, "persistence_legacy_changed");
    const riskyPrivileges = readPrivilegeSummary(containerName, config.dbName);
    assertRiskyIntermediatePrivileges(riskyPrivileges);

    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "hardening_migration_deploy");
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres_client_generate");
    postgresClientGenerated = true;
    const afterHardening = readSnapshot(containerName, config.dbName);
    assert.equal(afterHardening.migrationRows, 6, "hardening_migration_count_mismatch");
    assert.equal(afterHardening.failedMigrations, 0, "hardening_failed_migration_detected");
    assert.equal(afterHardening.editorialTables, 5, "hardening_editorial_tables_missing");
    assert.equal(afterHardening.editorialRows, 0, "hardening_editorial_rows_not_empty");
    assertLegacyStable(afterPersistence, afterHardening, "hardening_legacy_changed");
    assert.equal(afterHardening.legacyAclFingerprint, afterPersistence.legacyAclFingerprint, "legacy_acl_changed");
    const hardenedPrivileges = readPrivilegeSummary(containerName, config.dbName);
    assertHardenedPrivileges(hardenedPrivileges);
    assertRoleDenials(containerName);
    assertDefaultAclFutureObjects(containerName);
    await runServerRuntimeSmoke(databaseUrl);

    const secondDeploy = runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "hardening_second_deploy");
    assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "second_deploy_not_noop");
    const afterNoop = readSnapshot(containerName, config.dbName);
    assert.deepEqual(afterNoop, readSnapshot(containerName, config.dbName), "noop_snapshot_unstable");
    assert.equal(afterNoop.editorialAclFingerprint, afterHardening.editorialAclFingerprint, "noop_editorial_acl_changed");
    assert.equal(afterNoop.rlsFingerprint, afterHardening.rlsFingerprint, "noop_rls_changed");
    assert.equal(afterNoop.defaultAclFingerprint, afterHardening.defaultAclFingerprint, "noop_default_acl_changed");
    runDriftCheck(databaseUrl);

    writeFileSync(postDump, pgDump(containerName, config.dbName));
    restoreDump(containerName, config.restoreDbName, postDump, false);
    const restoreUrl = disposableUrl(port, config.restoreDbName);
    const restored = readSnapshot(containerName, config.restoreDbName);
    assert.equal(restored.migrationRows, 6, "post_hardening_restore_migration_count_mismatch");
    assert.equal(restored.failedMigrations, 0, "post_hardening_restore_failed_migration_detected");
    assert.equal(restored.editorialTables, 5, "post_hardening_restore_editorial_tables_missing");
    assert.equal(readPrivilegeSummary(containerName, config.restoreDbName).rlsEnabled, 5, "post_hardening_restore_rls_missing");
    await runServerRuntimeSmoke(restoreUrl);

    const sourceAfter = verifySourceDump();
    assert.deepEqual(sourceAfter, sourceBefore, "source_dump_changed");
    console.log(JSON.stringify({
      status: "pass",
      sourceDump: sourceAfter,
      baseline: { migrationRows: baseline.migrationRows, editorialTables: baseline.editorialTables },
      afterPersistence: {
        migrationRows: afterPersistence.migrationRows,
        anonTablePrivileges: sumRolePrivileges(riskyPrivileges.table.anon),
        authenticatedTablePrivileges: sumRolePrivileges(riskyPrivileges.table.authenticated),
        rlsEnabled: riskyPrivileges.rlsEnabled
      },
      afterHardening: {
        migrationRows: afterHardening.migrationRows,
        publicTablePrivileges: sumRolePrivileges(hardenedPrivileges.table.PUBLIC),
        anonTablePrivileges: sumRolePrivileges(hardenedPrivileges.table.anon),
        authenticatedTablePrivileges: sumRolePrivileges(hardenedPrivileges.table.authenticated),
        rlsEnabled: hardenedPrivileges.rlsEnabled,
        rlsForced: hardenedPrivileges.rlsForced,
        policies: hardenedPrivileges.policyCount,
        defaultAclRisk: hardenedPrivileges.defaultAclRisk
      },
      legacyAclStable: afterHardening.legacyAclFingerprint === afterPersistence.legacyAclFingerprint,
      secondDeploy: "no-op",
      drift: "zero",
      postHardeningRestore: "pass",
      realStagingConnections: 0
    }, null, 2));
  } finally {
    safeCleanup(containerName);
    rmSync(tempRoot, { recursive: true, force: true });
    if (postgresClientGenerated) restoreSqliteClient();
    verifySourceDump();
  }
}

function verifySourceDump() {
  assert.ok(existsSync(SOURCE_DUMP_PATH), "source_rollback_dump_missing");
  const bytes = statSync(SOURCE_DUMP_PATH).size;
  const sha256 = fileSha256(SOURCE_DUMP_PATH);
  assert.equal(sha256, EXPECTED_SOURCE_DUMP_SHA256, "source_rollback_dump_checksum_mismatch");
  assert.equal(bytes, EXPECTED_SOURCE_DUMP_BYTES, "source_rollback_dump_size_mismatch");
  const ignored = runCommand("git", ["check-ignore", "-v", SOURCE_DUMP_PATH], { label: "source_dump_git_ignore" });
  assert.equal(ignored.status, 0, "source_dump_must_be_gitignored");
  return { sha256, bytes };
}

function assertNoStagingEnvUsage() {
  assert.ok(!process.env.EDITORIAL_STAGING_PRIVILEGE_ANALYSIS_APPROVED, "staging_analysis_approval_must_not_be_set");
  assert.ok(!process.env.EDITORIAL_STAGING_MIGRATION_APPROVED, "staging_migration_approval_must_not_be_set");
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key}_remote_database_rejected`);
  }
}

function assertCustomDumpListing(containerName: string, dumpPath: string) {
  const result = runCommand("docker", ["run", "--rm", "-i", "--name", `${containerName}-list`, "-v", `${path.resolve(path.dirname(dumpPath))}:/dump`, config.image, "pg_restore", "--list", `/dump/${path.basename(dumpPath)}`], {
    label: "custom_dump_list"
  });
  assert.equal(result.status, 0, "custom_dump_listing_failed");
  assert.ok(result.stdout.includes("SCHEMA - public"), "custom_dump_public_schema_missing");
}

function startPostgres(containerName: string, port: number) {
  const result = runCommand("docker", [
    "run", "-d", "--name", containerName,
    "-e", `POSTGRES_USER=${config.dbUser}`,
    "-e", `POSTGRES_PASSWORD=${config.dbPassword}`,
    "-e", `POSTGRES_DB=${config.dbName}`,
    "-p", `127.0.0.1:${port}:5432`,
    config.image
  ], { label: "postgres_start" });
  assert.equal(result.status, 0, "postgres_start_failed");
}

async function waitForPostgres(containerName: string) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const ready = runCommand("docker", ["exec", containerName, "pg_isready", "-U", config.dbUser, "-d", config.dbName], { label: "pg_isready", allowFailure: true });
    if (ready.status === 0) {
      const smoke = runPsql(containerName, config.dbName, "SELECT 1", true);
      if (smoke.status === 0) return;
    }
    await delay(1_500);
  }
  throw new Error("postgres_not_ready");
}

function prepareDisposable(containerName: string) {
  runPsql(containerName, config.dbName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
  runPsql(containerName, config.dbName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  runPsql(containerName, config.dbName, `GRANT anon TO "${config.dbUser}"; GRANT authenticated TO "${config.dbUser}"`);
  runPsql(containerName, config.dbName, "DROP SCHEMA IF EXISTS public CASCADE");
}

function seedDisposableDefaultAclRisk(containerName: string, databaseName: string) {
  runPsql(containerName, databaseName, [
    "GRANT USAGE ON SCHEMA public TO PUBLIC",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO anon",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO authenticated",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO anon",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO authenticated",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon",
    "ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO authenticated"
  ].join("; "));
}

function restoreDump(containerName: string, databaseName: string, dumpPath: string, dropPublicBeforeRestore = true) {
  if (databaseName !== config.dbName) {
    runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-U", config.dbUser, databaseName], { label: "drop_restore_db", allowFailure: true });
    runCommand("docker", ["exec", "-i", containerName, "createdb", "-U", config.dbUser, databaseName], { label: "create_restore_db" });
    runPsql(containerName, databaseName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  }
  if (dropPublicBeforeRestore) runPsql(containerName, databaseName, "DROP SCHEMA IF EXISTS public CASCADE");
  const result = runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "-U", config.dbUser, "-d", databaseName], {
    label: "pg_restore",
    input: readFileSync(dumpPath)
  });
  assert.equal(result.status, 0, "pg_restore_failed");
}

function prepareMigrationWorkspace(tempRoot: string, includeHardening: boolean) {
  const root = path.join(tempRoot, includeHardening ? "all-migrations" : "first-five");
  const migrationsTarget = path.join(root, "migrations");
  mkdirSync(migrationsTarget, { recursive: true });
  cpSync("prisma/postgresql/schema.prisma", path.join(root, "schema.prisma"));
  for (const name of readdirSync("prisma/postgresql/migrations")) {
    const source = path.join("prisma", "postgresql", "migrations", name);
    if (!statSync(source).isDirectory()) continue;
    if (!includeHardening && name === HARDENING_MIGRATION) continue;
    cpSync(source, path.join(migrationsTarget, name), { recursive: true });
  }
  return path.join(root, "schema.prisma");
}

function readSnapshot(containerName: string, databaseName: string): Snapshot {
  const sql = `
    SELECT json_build_object(
      'migrationRows', (SELECT COUNT(*) FROM "_prisma_migrations"),
      'failedMigrations', (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL),
      'editorialTables', (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')),
      'editorialRows', COALESCE((SELECT SUM(n_live_tup) FROM pg_stat_user_tables WHERE schemaname = 'public' AND relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')), 0),
      'users', (SELECT COUNT(*) FROM "User"),
      'superAdmins', (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role"),
      'auditLogs', (SELECT COUNT(*) FROM "AuditLog"),
      'sitemapCandidates',
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60),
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
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, '') || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text, '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname IN ('User', 'AuditLog', 'KnowledgeDocument', 'ContentDraft', 'Article')
      ),
      'editorialAclFingerprint', (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ),
      'rlsFingerprint', (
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
      'defaultAclFingerprint', (
        SELECT md5(COALESCE(string_agg(defaclobjtype::text || ':' || COALESCE(defaclacl::text, ''), '|' ORDER BY oid), ''))
        FROM pg_default_acl
      )
    )::text;
  `;
  return parseSnapshot(runPsql(containerName, databaseName, sql).stdout.trim());
}

function parseSnapshot(source: string): Snapshot {
  const parsed: unknown = JSON.parse(source);
  assert.ok(isRecord(parsed), "snapshot_json_invalid");
  return {
    migrationRows: numberField(parsed, "migrationRows"),
    failedMigrations: numberField(parsed, "failedMigrations"),
    editorialTables: numberField(parsed, "editorialTables"),
    editorialRows: numberField(parsed, "editorialRows"),
    users: numberField(parsed, "users"),
    superAdmins: numberField(parsed, "superAdmins"),
    auditLogs: numberField(parsed, "auditLogs"),
    sitemapCandidates: numberField(parsed, "sitemapCandidates"),
    legacyFingerprint: stringField(parsed, "legacyFingerprint"),
    legacyAclFingerprint: stringField(parsed, "legacyAclFingerprint"),
    editorialAclFingerprint: stringField(parsed, "editorialAclFingerprint"),
    rlsFingerprint: stringField(parsed, "rlsFingerprint"),
    defaultAclFingerprint: stringField(parsed, "defaultAclFingerprint")
  };
}

function readPrivilegeSummary(containerName: string, databaseName: string): PrivilegeSummary {
  return {
    table: readTablePrivileges(containerName, databaseName),
    sequence: readSequencePrivileges(containerName, databaseName),
    schemaCreate: readSchemaPrivilege(containerName, databaseName, "CREATE"),
    schemaUsage: readSchemaPrivilege(containerName, databaseName, "USAGE"),
    rlsEnabled: numberSql(containerName, databaseName, `SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink') AND c.relrowsecurity`),
    rlsForced: numberSql(containerName, databaseName, `SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink') AND c.relforcerowsecurity`),
    policyCount: numberSql(containerName, databaseName, `SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')`),
    defaultAclRisk: readDefaultAclRisk(containerName, databaseName)
  };
}

function readTablePrivileges(containerName: string, databaseName: string) {
  const matrix = emptyTableMatrix();
  for (const role of ROLES) {
    for (const privilege of TABLE_PRIVILEGES) {
      matrix[role][privilege] = numberSql(containerName, databaseName, `
        SELECT COUNT(*)
        FROM (VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')) t(table_name)
        WHERE CASE
          WHEN '${role}' = 'PUBLIC' THEN EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN aclexplode(c.relacl) acl
            WHERE n.nspname = 'public' AND c.relname = t.table_name AND acl.grantee = 0 AND acl.privilege_type = '${privilege}'
          )
          ELSE has_table_privilege('${role}', format('%I.%I', 'public', t.table_name), '${privilege}')
        END
      `);
    }
  }
  return matrix;
}

function readSequencePrivileges(containerName: string, databaseName: string) {
  const matrix = emptySequenceMatrix();
  for (const role of ROLES) {
    for (const privilege of SEQUENCE_PRIVILEGES) {
      matrix[role][privilege] = numberSql(containerName, databaseName, `
        WITH sequences AS (
          SELECT DISTINCT seq.relname AS sequence_name
          FROM pg_class tbl
          JOIN pg_namespace tbl_ns ON tbl_ns.oid = tbl.relnamespace AND tbl_ns.nspname = 'public'
          JOIN pg_depend dep ON dep.refobjid = tbl.oid
          JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
          JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace AND seq_ns.nspname = 'public'
          WHERE tbl.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
        )
        SELECT COUNT(*) FROM sequences
        WHERE CASE
          WHEN '${role}' = 'PUBLIC' THEN false
          ELSE has_sequence_privilege('${role}', format('%I.%I', 'public', sequence_name), '${privilege}')
        END
      `);
    }
  }
  return matrix;
}

function readSchemaPrivilege(containerName: string, databaseName: string, privilege: "USAGE" | "CREATE") {
  return {
    PUBLIC: numberSql(containerName, databaseName, `SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_namespace n CROSS JOIN aclexplode(n.nspacl) acl WHERE n.nspname = 'public' AND acl.grantee = 0 AND acl.privilege_type = '${privilege}') THEN 1 ELSE 0 END`) === 1,
    anon: numberSql(containerName, databaseName, `SELECT CASE WHEN has_schema_privilege('anon', 'public', '${privilege}') THEN 1 ELSE 0 END`) === 1,
    authenticated: numberSql(containerName, databaseName, `SELECT CASE WHEN has_schema_privilege('authenticated', 'public', '${privilege}') THEN 1 ELSE 0 END`) === 1
  };
}

function readDefaultAclRisk(containerName: string, databaseName: string): PrivilegeSummary["defaultAclRisk"] {
  const tableSql = "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'r' AND r.rolname = ";
  const sequenceSql = "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'S' AND r.rolname = ";
  const functionSql = "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl JOIN pg_roles r ON r.oid = acl.grantee WHERE d.defaclobjtype = 'f' AND r.rolname = ";
  return {
    PUBLIC: { tables: 0, sequences: 0, functions: numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) acl WHERE d.defaclobjtype = 'f' AND acl.grantee = 0") },
    anon: { tables: numberSql(containerName, databaseName, `${tableSql}'anon'`), sequences: numberSql(containerName, databaseName, `${sequenceSql}'anon'`), functions: numberSql(containerName, databaseName, `${functionSql}'anon'`) },
    authenticated: { tables: numberSql(containerName, databaseName, `${tableSql}'authenticated'`), sequences: numberSql(containerName, databaseName, `${sequenceSql}'authenticated'`), functions: numberSql(containerName, databaseName, `${functionSql}'authenticated'`) }
  };
}

function assertRiskyIntermediatePrivileges(summary: PrivilegeSummary) {
  assert.equal(sumRolePrivileges(summary.table.PUBLIC), 0, "intermediate_public_table_privileges_unexpected");
  assert.equal(sumRolePrivileges(summary.table.anon), 35, "intermediate_anon_table_privileges_not_reproduced");
  assert.equal(sumRolePrivileges(summary.table.authenticated), 35, "intermediate_authenticated_table_privileges_not_reproduced");
  assert.equal(summary.rlsEnabled, 0, "intermediate_rls_unexpected");
  assert.equal(summary.policyCount, 0, "intermediate_policy_unexpected");
}

function assertHardenedPrivileges(summary: PrivilegeSummary) {
  assert.equal(sumRolePrivileges(summary.table.PUBLIC), 0, "hardened_public_table_privileges_unexpected");
  assert.equal(sumRolePrivileges(summary.table.anon), 0, "hardened_anon_table_privileges_unexpected");
  assert.equal(sumRolePrivileges(summary.table.authenticated), 0, "hardened_authenticated_table_privileges_unexpected");
  assert.equal(sumRolePrivileges(summary.sequence.PUBLIC), 0, "hardened_public_sequence_privileges_unexpected");
  assert.equal(sumRolePrivileges(summary.sequence.anon), 0, "hardened_anon_sequence_privileges_unexpected");
  assert.equal(sumRolePrivileges(summary.sequence.authenticated), 0, "hardened_authenticated_sequence_privileges_unexpected");
  assert.equal(summary.schemaCreate.PUBLIC, false, "public_schema_create_unexpected");
  assert.equal(summary.schemaCreate.anon, false, "anon_schema_create_unexpected");
  assert.equal(summary.schemaCreate.authenticated, false, "authenticated_schema_create_unexpected");
  assert.equal(summary.schemaUsage.PUBLIC, true, "public_schema_usage_changed");
  assert.equal(summary.schemaUsage.anon, true, "anon_schema_usage_changed");
  assert.equal(summary.schemaUsage.authenticated, true, "authenticated_schema_usage_changed");
  assert.equal(summary.rlsEnabled, 5, "rls_not_enabled_for_all_editorial_tables");
  assert.equal(summary.rlsForced, 0, "force_rls_should_not_be_enabled");
  assert.equal(summary.policyCount, 0, "policies_should_not_exist");
  assert.equal(summary.defaultAclRisk.anon.tables + summary.defaultAclRisk.anon.sequences + summary.defaultAclRisk.anon.functions, 0, "anon_default_acl_risk_remaining");
  assert.equal(summary.defaultAclRisk.authenticated.tables + summary.defaultAclRisk.authenticated.sequences + summary.defaultAclRisk.authenticated.functions, 0, "authenticated_default_acl_risk_remaining");
}

function assertRoleDenials(containerName: string) {
  for (const role of ["anon", "authenticated"] as const) {
    for (const statement of [
      `SET ROLE ${role}; SELECT COUNT(*) FROM "EditorialItem";`,
      `SET ROLE ${role}; INSERT INTO "EditorialItem" ("id", "contentFamily", "updatedAt") VALUES ('denied_${role}', 'ARTICLE', CURRENT_TIMESTAMP);`,
      `SET ROLE ${role}; UPDATE "EditorialItem" SET "version" = "version" WHERE false;`,
      `SET ROLE ${role}; DELETE FROM "EditorialItem" WHERE false;`,
      `SET ROLE ${role}; TRUNCATE TABLE "EditorialItem";`
    ]) {
      assert.notEqual(runPsql("unused", config.dbName, statement, true, containerName).status, 0, `${role}_statement_should_be_denied`);
    }
    assert.equal(numberSql(containerName, config.dbName, `SELECT CASE WHEN has_table_privilege('${role}', 'public."EditorialItem"', 'REFERENCES') THEN 1 ELSE 0 END`), 0, `${role}_references_should_be_denied`);
    assert.equal(numberSql(containerName, config.dbName, `SELECT CASE WHEN has_table_privilege('${role}', 'public."EditorialItem"', 'TRIGGER') THEN 1 ELSE 0 END`), 0, `${role}_trigger_should_be_denied`);
  }
}

function assertDefaultAclFutureObjects(containerName: string) {
  runPsql(containerName, config.dbName, [
    "DROP TABLE IF EXISTS future_editorial_acl_table",
    "DROP SEQUENCE IF EXISTS future_editorial_acl_sequence",
    "DROP FUNCTION IF EXISTS future_editorial_acl_function()",
    "CREATE TABLE future_editorial_acl_table (id text PRIMARY KEY)",
    "CREATE SEQUENCE future_editorial_acl_sequence",
    "CREATE FUNCTION future_editorial_acl_function() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$"
  ].join("; "));
  for (const role of ["anon", "authenticated"] as const) {
    assert.equal(numberSql(containerName, config.dbName, `SELECT CASE WHEN has_table_privilege('${role}', 'public.future_editorial_acl_table', 'SELECT') THEN 1 ELSE 0 END`), 0, `${role}_future_table_select_unexpected`);
    assert.equal(numberSql(containerName, config.dbName, `SELECT CASE WHEN has_sequence_privilege('${role}', 'public.future_editorial_acl_sequence', 'USAGE') THEN 1 ELSE 0 END`), 0, `${role}_future_sequence_usage_unexpected`);
    assert.equal(numberSql(containerName, config.dbName, `SELECT CASE WHEN has_function_privilege('${role}', 'public.future_editorial_acl_function()', 'EXECUTE') THEN 1 ELSE 0 END`), 0, `${role}_future_function_execute_unexpected`);
  }
  runPsql(containerName, config.dbName, "DROP TABLE future_editorial_acl_table; DROP SEQUENCE future_editorial_acl_sequence; DROP FUNCTION future_editorial_acl_function()");
}

async function runServerRuntimeSmoke(databaseUrl: string) {
  const smokeParent = path.join(process.cwd(), "var");
  mkdirSync(smokeParent, { recursive: true });
  const smokeRoot = mkdtempSync(path.join(smokeParent, "editorial-runtime-smoke-"));
  const smokeScript = path.join(smokeRoot, "runtime-smoke.ts");
  const serviceModuleUrl = pathToFileURL(path.join(process.cwd(), "lib", "editorial", "persistence-service.ts")).href;
  writeFileSync(smokeScript, runtimeSmokeSource(serviceModuleUrl));
  try {
    const result = runCommand(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), smokeScript], {
      label: "server_runtime_smoke",
      allowFailure: true,
      env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
      secrets: [databaseUrl]
    });
    assert.equal(result.status, 0, `server_runtime_smoke_failed:${result.stdout}${result.stderr}`);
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
  const marker = "hardening_" + randomBytes(4).toString("hex");
  try {
    const service = createEditorialPersistenceService(database);
    await database.user.createMany({
      data: [
        { id: marker + "_admin", email: marker + ".admin@example.test", role: Role.SUPER_ADMIN, name: "Hardening Admin" },
        { id: marker + "_editor", email: marker + ".editor@example.test", role: Role.EDITOR, name: "Hardening Editor" },
        { id: marker + "_lawyer", email: marker + ".lawyer@example.test", role: Role.LAWYER, name: "Hardening Lawyer" }
      ]
    });
    const article = await database.article.create({ data: { id: marker + "_article", title: "Hardening smoke", slug: marker + "-article", excerpt: "Smoke", content: "Synthetic content.", category: "Smoke" } });
    const initial = await service.createEditorialItemWithInitialRevision({
      contentFamily: "ARTICLE",
      target: { contentFamily: "ARTICLE", articleId: article.id },
      expectedTargetFamily: "ARTICLE",
      initialStatus: "IN_REVIEW",
      sourceType: "HUMAN",
      title: "Hardening smoke",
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
        throw new Error("hardening_rollback");
      }),
      /hardening_rollback/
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

function assertLegacyStable(before: Snapshot, after: Snapshot, message: string) {
  assert.equal(after.users, before.users, message);
  assert.equal(after.superAdmins, before.superAdmins, message);
  assert.equal(after.auditLogs, before.auditLogs, message);
  assert.equal(after.sitemapCandidates, before.sitemapCandidates, message);
  assert.equal(after.legacyFingerprint, before.legacyFingerprint, message);
}

function pgDump(containerName: string, databaseName: string) {
  return runCommandBuffer("docker", ["exec", "-i", containerName, "pg_dump", "--format=custom", "--no-owner", "--no-acl", "-U", config.dbUser, databaseName], { label: "pg_dump" });
}

function runDriftCheck(databaseUrl: string) {
  const result = runNpx(["prisma", "migrate", "diff", "--from-url", databaseUrl, "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"], databaseUrl, "drift_check", true);
  assert.equal(result.status, 0, `schema_drift_detected:${result.stdout}${result.stderr}`);
}

function numberSql(containerName: string, databaseName: string, sql: string) {
  return Number(runPsql(containerName, databaseName, sql).stdout.trim());
}

function runPsql(containerName: string, databaseName: string, sql: string, allowFailure = false, overrideContainerName?: string) {
  return runCommand("docker", ["exec", "-i", overrideContainerName ?? containerName, "psql", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", databaseName, "-c", sql], {
    label: "psql",
    allowFailure
  });
}

function emptyTableMatrix(): Record<RoleName, Record<TablePrivilege, number>> {
  return {
    PUBLIC: { SELECT: 0, INSERT: 0, UPDATE: 0, DELETE: 0, TRUNCATE: 0, REFERENCES: 0, TRIGGER: 0 },
    anon: { SELECT: 0, INSERT: 0, UPDATE: 0, DELETE: 0, TRUNCATE: 0, REFERENCES: 0, TRIGGER: 0 },
    authenticated: { SELECT: 0, INSERT: 0, UPDATE: 0, DELETE: 0, TRUNCATE: 0, REFERENCES: 0, TRIGGER: 0 }
  };
}

function emptySequenceMatrix(): Record<RoleName, Record<SequencePrivilege, number>> {
  return {
    PUBLIC: { USAGE: 0, SELECT: 0, UPDATE: 0 },
    anon: { USAGE: 0, SELECT: 0, UPDATE: 0 },
    authenticated: { USAGE: 0, SELECT: 0, UPDATE: 0 }
  };
}

function sumRolePrivileges(privileges: Record<string, number>) {
  return Object.values(privileges).reduce((sum, count) => sum + count, 0);
}

function fileSha256(filePath: string) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberField(value: Record<string, unknown>, key: keyof Snapshot): number {
  const field = value[key];
  if (typeof field !== "number") throw new Error(`snapshot_${String(key)}_invalid`);
  return field;
}

function stringField(value: Record<string, unknown>, key: keyof Snapshot): string {
  const field = value[key];
  if (typeof field !== "string") throw new Error(`snapshot_${String(key)}_invalid`);
  return field;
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
  return `postgresql://${config.dbUser}:${config.dbPassword}@127.0.0.1:${port}/${databaseName}?schema=public`;
}

function runNpx(args: string[], databaseUrl: string, label: string, allowFailure = false) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    allowFailure,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
    secrets: [databaseUrl]
  });
}

function restoreSqliteClient() {
  let lastOutput = "";
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
      label: "sqlite_prisma_generate",
      env: { DATABASE_URL: undefined, DIRECT_URL: undefined },
      allowFailure: true
    });
    if (result.status === 0) return;
    lastOutput = `${result.stdout}${result.stderr}`;
    sleepSync(attempt * 1_000);
  }
  throw new Error(`sqlite_prisma_generate_failed:${lastOutput}`);
}

function safeCleanup(containerName: string) {
  runCommand("docker", ["rm", "-f", containerName], { label: "container_cleanup", allowFailure: true });
  const containers = runCommand("docker", ["ps", "-a", "--filter", `name=${containerName}`, "--format", "{{.Names}}"], { label: "verify_container_cleanup" }).stdout;
  assert.equal(containers.trim(), "", "disposable_container_cleanup_failed");
}

function assertSafeAmbientEnvironment() {
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key}_remote_database_rejected`);
  }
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
  return { stdout, stderr, status: result.status };
}

function runCommandBuffer(command: string, args: string[], options: { label: string }) {
  const result = spawnSync(command, args, { cwd: process.cwd(), encoding: undefined });
  if (result.error) throw new Error(`${options.label}_failed:${result.error.message}`);
  if (typeof result.status === "number" && result.status !== 0) throw new Error(`${options.label}_failed:${sanitize(result.stderr.toString("utf8"), [])}`);
  return result.stdout;
}

function sanitize(value: string, secrets: readonly string[]) {
  let clean = value.replaceAll(config.dbPassword, "[redacted-test-password]");
  for (const secret of secrets) clean = clean.split(secret).join("[redacted]");
  return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

function sleepSync(milliseconds: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message, []) : "editorial_security_hardening_postgres_failed");
  process.exitCode = 1;
});
