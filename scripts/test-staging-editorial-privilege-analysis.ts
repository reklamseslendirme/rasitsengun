import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";

const ENV_PATH = ".env.staging.local";
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const EXPECTED_DUMP_SHA256 = "9bdd63fa72e99c578d90cb8737bbdc257c639cac420b3b71237978df391ec554";
const EXPECTED_DUMP_BYTES = 137362;
const DUMP_PATH = "var/editorial-staging-migration-rollout/rollback.dump";
const EDITORIAL_MIGRATION = "20260717010000_add_editorial_workflow_persistence_foundation";
const EXPECTED_MIGRATION_SHA256 = "25f7a7e0ac32a0ea8f888baf56cacd790d7eb92866cf973eeb9321443ae3e799";
const HARDENING_MIGRATION = "20260718010000_harden_editorial_privileges";
const EXPECTED_HARDENING_SHA256 = "118c6c42aae3597ddeaed9b0dffb84c260fe34f5ee2696ad691b558faacfdb79";
const EDITORIAL_TABLES = ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"] as const;
const EXPECTED_EMPTY_EDITORIAL_ROWS = 0;
const EXPECTED_BACKFILLED_EDITORIAL_ROWS = 205;
const ROLES = ["PUBLIC", "anon", "authenticated"] as const;
const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
const SEQUENCE_PRIVILEGES = ["USAGE", "SELECT", "UPDATE"] as const;
const SCHEMA_PRIVILEGES = ["USAGE", "CREATE"] as const;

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
type SchemaPrivilege = (typeof SCHEMA_PRIVILEGES)[number];
type RiskClass =
  | "CRITICAL_DIRECT_WRITE"
  | "HIGH_DIRECT_READ"
  | "MEDIUM_GRANTED_BUT_RLS_BLOCKED"
  | "LOW_SCHEMA_USAGE_ONLY"
  | "SAFE_NO_PUBLIC_ROLE_ACCESS"
  | "REVIEW_REQUIRED";
type ExposureClass =
  | "NOT_EXPOSED_BY_PRIVILEGE"
  | "EXPOSED_BUT_RLS_DENIED"
  | "POTENTIALLY_READABLE"
  | "POTENTIALLY_WRITABLE"
  | "INDETERMINATE";
type PolicyClass = "NO_POLICY" | "DENY_BY_DEFAULT_RLS" | "ROLE_RESTRICTED_POLICY" | "BROAD_POLICY" | "UNKNOWN_POLICY";
type OwnerClass = "DATABASE_OWNER" | "MIGRATION_ROLE" | "SERVICE_ROLE" | "PLATFORM_INTERNAL" | "UNKNOWN_OWNER";
type PrivilegeMatrix = Record<RoleName, Record<string, number>>;
type Snapshot = {
  appliedMigrations: number;
  failedMigrations: number;
  pendingMigrations: number;
  publicTables: number;
  editorialTables: number;
  editorialRows: number;
  auditLogs: number;
  users: number;
  legacyFingerprint: string;
  aclFingerprint: string;
  rlsFingerprint: string;
  defaultAclFingerprint: string;
};
type TableReport = {
  tableName: string;
  ownerClass: OwnerClass;
  rlsEnabled: boolean;
  rlsForced: boolean;
  policyCount: number;
  policyClass: PolicyClass;
  publicPrivileges: string[];
  anonPrivileges: string[];
  authenticatedPrivileges: string[];
  publicExplicitPrivileges: string[];
  anonExplicitPrivileges: string[];
  authenticatedExplicitPrivileges: string[];
  publicGrantablePrivileges: string[];
  anonGrantablePrivileges: string[];
  authenticatedGrantablePrivileges: string[];
  sequenceCount: number;
  sequencePrivileges: PrivilegeMatrix;
  aclSource: string;
  riskClass: RiskClass;
  postgrestExposure: ExposureClass;
  hardeningRequired: boolean;
};
type AnalysisReport = {
  target: {
    environment: "staging";
    fingerprint: "matched";
    postgresMajor: number;
    appliedMigrations: number;
    failedMigrations: number;
    pendingMigrations: number;
    editorialTables: number;
    editorialRows: number;
    analysisApproval: "present";
    writeApprovals: "absent";
  };
  migration: { name: string; sha256: string; match: boolean };
  tables: TableReport[];
  tablePrivilegeCounts: Record<RoleName, Record<TablePrivilege, number>>;
  schemaPrivileges: Record<RoleName, Record<SchemaPrivilege, boolean>>;
  sequencePrivilegeCounts: Record<RoleName, Record<SequencePrivilege, number>>;
  informationSchemaGrantCounts: Record<RoleName, Record<TablePrivilege, number>>;
  defaultAcl: {
    tablePrivileges: Record<RoleName, Record<string, number>>;
    sequencePrivileges: Record<RoleName, Record<string, number>>;
    functionPrivileges: Record<RoleName, Record<string, number>>;
    outOfScopeGrants: number;
    futureRisk: boolean;
    rootCause: "MIGRATION_SQL" | "DEFAULT_ACL" | "DATABASE_DEFAULT" | "INDETERMINATE";
  };
  legacyComparison: Array<{ tableName: string; publicPrivileges: number; anonPrivileges: number; authenticatedPrivileges: number; rlsEnabled: boolean; policyCount: number }>;
  rootCause: {
    publicRows: number;
    informationSchemaPublicRows: number;
    publicRowsArePseudoRole: boolean;
    perTable: Record<string, number>;
    privilegeTypes: Record<string, number>;
    migrationSqlDirectGrant: boolean;
    defaultAclLikely: boolean;
    hardeningRequired: boolean;
  };
  immutability: { stable: boolean; before: Snapshot; after: Snapshot };
  rollbackDump: { exists: boolean; sha256Match: boolean; bytesMatch: boolean; gitIgnored: boolean };
  writes: 0;
};
type RolePrivilegeFixture = {
  role: RoleName;
  tablePrivileges: string[];
  schemaPrivileges: string[];
  sequencePrivileges: string[];
  rlsEnabled: boolean;
  policyClass: PolicyClass;
  ownerPrivileges?: string[];
  defaultAclPrivileges?: string[];
  unknownAcl?: boolean;
};

export function classifyRisk(input: RolePrivilegeFixture): RiskClass {
  if (input.unknownAcl) return "REVIEW_REQUIRED";
  const writePrivileges = input.tablePrivileges.filter((privilege) => ["INSERT", "UPDATE", "DELETE", "TRUNCATE"].includes(privilege));
  if (writePrivileges.length > 0 && !input.rlsEnabled) return "CRITICAL_DIRECT_WRITE";
  if (input.tablePrivileges.includes("SELECT") && !input.rlsEnabled) return "HIGH_DIRECT_READ";
  if (input.tablePrivileges.length > 0 && input.rlsEnabled && input.policyClass !== "ROLE_RESTRICTED_POLICY") return "MEDIUM_GRANTED_BUT_RLS_BLOCKED";
  if (input.schemaPrivileges.includes("CREATE") || input.sequencePrivileges.includes("UPDATE")) return "REVIEW_REQUIRED";
  if (input.schemaPrivileges.includes("USAGE")) return "LOW_SCHEMA_USAGE_ONLY";
  return "SAFE_NO_PUBLIC_ROLE_ACCESS";
}

export function classifyExposure(input: RolePrivilegeFixture): ExposureClass {
  const hasWrite = input.tablePrivileges.some((privilege) => ["INSERT", "UPDATE", "DELETE", "TRUNCATE"].includes(privilege));
  const hasRead = input.tablePrivileges.includes("SELECT");
  if (!hasRead && !hasWrite) return "NOT_EXPOSED_BY_PRIVILEGE";
  if (hasWrite && (!input.rlsEnabled || input.policyClass === "BROAD_POLICY")) return "POTENTIALLY_WRITABLE";
  if (hasRead && (!input.rlsEnabled || input.policyClass === "BROAD_POLICY")) return "POTENTIALLY_READABLE";
  if (input.rlsEnabled && input.policyClass === "DENY_BY_DEFAULT_RLS") return "EXPOSED_BUT_RLS_DENIED";
  return "INDETERMINATE";
}

export function countThirtyPublicRows(tables: number, privilegesPerTable: number) {
  return tables * privilegesPerTable;
}

export function isWriteSql(sql: string) {
  return /\b(INSERT|UPDATE|DELETE|UPSERT|TRUNCATE|CREATE|ALTER|DROP|REVOKE|GRANT|MERGE|CALL|COPY|LOCK|VACUUM|ANALYZE)\b/i.test(sql);
}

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
    const worker = runNpx(["tsx", "scripts/test-staging-editorial-privilege-analysis.ts", "worker"], env, "staging_editorial_privilege_worker");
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
    const report = await analyzeStaging(prisma, Prisma);
    console.log(JSON.stringify(safeReport(report), null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

async function analyzeStaging(prisma: QueryClient, Prisma: PrismaSql): Promise<AnalysisReport> {
  const before = await readSnapshot(prisma, Prisma);
  const postgresMajor = await readPostgresMajor(prisma, Prisma);
  const migrationSha256 = migrationChecksum();
  const hardeningSha256 = hardeningMigrationChecksum();
  assert.equal(postgresMajor, 17, "staging_postgres_major_mismatch");
  assert.equal(migrationSha256, EXPECTED_MIGRATION_SHA256, "editorial_migration_checksum_mismatch");
  assert.equal(hardeningSha256, EXPECTED_HARDENING_SHA256, "hardening_migration_checksum_mismatch");
  assert.equal(before.appliedMigrations, 6, "staging_applied_migration_count_mismatch");
  assert.equal(before.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(before.pendingMigrations, 0, "staging_pending_migrations_detected");
  assert.equal(before.editorialTables, EDITORIAL_TABLES.length, "staging_editorial_table_count_mismatch");
  assert.ok(
    before.editorialRows === EXPECTED_EMPTY_EDITORIAL_ROWS || before.editorialRows === EXPECTED_BACKFILLED_EDITORIAL_ROWS,
    "staging_editorial_rows_unexpected"
  );

  const tablePrivileges = await readTablePrivileges(prisma, Prisma);
  const informationSchemaGrantCounts = await readInformationSchemaGrantCounts(prisma, Prisma);
  const schemaPrivileges = await readSchemaPrivileges(prisma, Prisma);
  const sequencePrivileges = await readSequencePrivileges(prisma, Prisma);
  const rls = await readRlsPolicies(prisma, Prisma);
  const owners = await readOwners(prisma, Prisma);
  const defaultAcl = await readDefaultAcl(prisma, Prisma);
  const legacyComparison = await readLegacyComparison(prisma, Prisma);
  const after = await readSnapshot(prisma, Prisma);
  assert.deepEqual(after, before, "staging_privilege_analysis_metadata_changed");

  const tables = EDITORIAL_TABLES.map((tableName) => buildTableReport({
    tableName,
    ownerClass: owners[tableName] ?? "UNKNOWN_OWNER",
    tablePrivileges,
    schemaPrivileges,
    sequencePrivileges,
    rls: rls[tableName] ?? { enabled: false, forced: false, policyCount: 0, policyClass: "NO_POLICY" }
  }));
  const tablePrivilegeCounts = countTablePrivileges(tablePrivileges);
  const sequencePrivilegeCounts = countMatrix(sequencePrivileges);
  const rootCause = buildRootCause(tablePrivileges, tablePrivilegeCounts, informationSchemaGrantCounts, defaultAcl);

  return {
    target: {
      environment: "staging",
      fingerprint: "matched",
      postgresMajor,
      appliedMigrations: before.appliedMigrations,
      failedMigrations: before.failedMigrations,
      pendingMigrations: before.pendingMigrations,
      editorialTables: before.editorialTables,
      editorialRows: before.editorialRows,
      analysisApproval: "present",
      writeApprovals: "absent"
    },
    migration: { name: `${EDITORIAL_MIGRATION}+${HARDENING_MIGRATION}`, sha256: hardeningSha256, match: true },
    tables,
    tablePrivilegeCounts,
    schemaPrivileges,
    sequencePrivilegeCounts,
    informationSchemaGrantCounts,
    defaultAcl,
    legacyComparison,
    rootCause,
    immutability: { stable: JSON.stringify(before) === JSON.stringify(after), before, after },
    rollbackDump: verifyRollbackDump(),
    writes: 0
  };
}

function buildTableReport(input: {
  tableName: string;
  ownerClass: OwnerClass;
  tablePrivileges: Record<string, Record<RoleName, Record<string, { explicit: boolean; effective: boolean; grantable: boolean }>>>;
  schemaPrivileges: Record<RoleName, Record<SchemaPrivilege, boolean>>;
  sequencePrivileges: Record<string, Record<RoleName, Record<string, number>>>;
  rls: { enabled: boolean; forced: boolean; policyCount: number; policyClass: PolicyClass };
}): TableReport {
  const byRole = input.tablePrivileges[input.tableName] ?? emptyPrivilegeRows();
  const sequenceMatrix = input.sequencePrivileges[input.tableName] ?? emptyCountMatrix(SEQUENCE_PRIVILEGES);
  const publicPrivileges = privilegesFor(byRole.PUBLIC, "effective");
  const anonPrivileges = privilegesFor(byRole.anon, "effective");
  const authenticatedPrivileges = privilegesFor(byRole.authenticated, "effective");
  const publicFixture: RolePrivilegeFixture = {
    role: "PUBLIC",
    tablePrivileges: publicPrivileges,
    schemaPrivileges: boolPrivileges(input.schemaPrivileges.PUBLIC),
    sequencePrivileges: countPrivileges(sequenceMatrix.PUBLIC),
    rlsEnabled: input.rls.enabled,
    policyClass: input.rls.policyClass
  };
  const anonFixture: RolePrivilegeFixture = {
    role: "anon",
    tablePrivileges: anonPrivileges,
    schemaPrivileges: boolPrivileges(input.schemaPrivileges.anon),
    sequencePrivileges: countPrivileges(sequenceMatrix.anon),
    rlsEnabled: input.rls.enabled,
    policyClass: input.rls.policyClass
  };
  const authenticatedFixture: RolePrivilegeFixture = {
    role: "authenticated",
    tablePrivileges: authenticatedPrivileges,
    schemaPrivileges: boolPrivileges(input.schemaPrivileges.authenticated),
    sequencePrivileges: countPrivileges(sequenceMatrix.authenticated),
    rlsEnabled: input.rls.enabled,
    policyClass: input.rls.policyClass
  };
  const riskClass = maxRisk([classifyRisk(publicFixture), classifyRisk(anonFixture), classifyRisk(authenticatedFixture)]);
  const exposureClass = maxExposure([classifyExposure(publicFixture), classifyExposure(anonFixture), classifyExposure(authenticatedFixture)]);
  return {
    tableName: input.tableName,
    ownerClass: input.ownerClass,
    rlsEnabled: input.rls.enabled,
    rlsForced: input.rls.forced,
    policyCount: input.rls.policyCount,
    policyClass: input.rls.policyClass,
    publicPrivileges,
    anonPrivileges,
    authenticatedPrivileges,
    publicExplicitPrivileges: privilegesFor(byRole.PUBLIC, "explicit"),
    anonExplicitPrivileges: privilegesFor(byRole.anon, "explicit"),
    authenticatedExplicitPrivileges: privilegesFor(byRole.authenticated, "explicit"),
    publicGrantablePrivileges: privilegesFor(byRole.PUBLIC, "grantable"),
    anonGrantablePrivileges: privilegesFor(byRole.anon, "grantable"),
    authenticatedGrantablePrivileges: privilegesFor(byRole.authenticated, "grantable"),
    sequenceCount: Object.values(sequenceMatrix).some((role) => Object.values(role).some((count) => count > 0)) ? 1 : 0,
    sequencePrivileges: sequenceMatrix,
    aclSource: privilegesFor(byRole.PUBLIC, "explicit").length > 0 ? "EXPLICIT_TABLE_ACL" : "NO_PUBLIC_TABLE_ACL",
    riskClass,
    postgrestExposure: exposureClass,
    hardeningRequired: riskClass !== "SAFE_NO_PUBLIC_ROLE_ACCESS" && riskClass !== "LOW_SCHEMA_USAGE_ONLY"
  };
}

async function readPostgresMajor(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

async function readSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<Array<{
    applied_migrations: bigint;
    failed_migrations: bigint;
    public_tables: bigint;
    editorial_tables: bigint;
    editorial_rows: bigint;
    audit_logs: bigint;
    users: bigint;
    legacy_fingerprint: string;
    acl_fingerprint: string;
    rls_fingerprint: string;
    default_acl_fingerprint: string;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations") AS applied_migrations,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS public_tables,
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')) AS editorial_tables,
      (
        SELECT COALESCE(SUM(n_live_tup), 0)
        FROM pg_stat_user_tables
        WHERE schemaname = 'public' AND relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      ) AS editorial_rows,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_logs,
      (SELECT COUNT(*) FROM "User") AS users,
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
        SELECT md5(COALESCE(string_agg(c.relname || ':' || COALESCE(c.relacl::text, ''), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
      ) AS acl_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || c.relforcerowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), ''))
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN (
          SELECT schemaname, tablename, COUNT(*) AS policy_count
          FROM pg_policies
          GROUP BY schemaname, tablename
        ) p ON p.schemaname = n.nspname AND p.tablename = c.relname
        WHERE n.nspname = 'public'
      ) AS rls_fingerprint,
      (
        SELECT md5(COALESCE(string_agg(defaclobjtype::text || ':' || COALESCE(defaclacl::text, ''), '|' ORDER BY oid), ''))
        FROM pg_default_acl
      ) AS default_acl_fingerprint
  `);
  const row = rows[0];
  assert.ok(row, "staging_snapshot_missing");
  return {
    appliedMigrations: Number(row.applied_migrations),
    failedMigrations: Number(row.failed_migrations),
    pendingMigrations: localPostgresMigrations() - Number(row.applied_migrations),
    publicTables: Number(row.public_tables),
    editorialTables: Number(row.editorial_tables),
    editorialRows: Number(row.editorial_rows),
    auditLogs: Number(row.audit_logs),
    users: Number(row.users),
    legacyFingerprint: row.legacy_fingerprint,
    aclFingerprint: row.acl_fingerprint,
    rlsFingerprint: row.rls_fingerprint,
    defaultAclFingerprint: row.default_acl_fingerprint
  };
}

async function readTablePrivileges(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{
    table_name: string;
    role_name: RoleName;
    privilege_type: string;
    explicit_acl: boolean;
    effective_acl: boolean;
    grantable_acl: boolean;
  }>>(Prisma.sql`
    WITH target_tables(table_name) AS (
      VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')
    ),
    target_roles(role_name) AS (VALUES ('PUBLIC'), ('anon'), ('authenticated')),
    target_privileges(privilege_type) AS (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'))
    SELECT
      t.table_name,
      r.role_name,
      p.privilege_type,
      EXISTS (
        SELECT 1
        FROM aclexplode(c.relacl) acl
        LEFT JOIN pg_roles grantee_role ON grantee_role.oid = acl.grantee
        WHERE ((acl.grantee = 0 AND r.role_name = 'PUBLIC') OR grantee_role.rolname = r.role_name)
          AND acl.privilege_type = p.privilege_type
      ) AS explicit_acl,
      CASE
        WHEN r.role_name = 'PUBLIC' THEN EXISTS (
          SELECT 1
          FROM aclexplode(c.relacl) acl
          WHERE acl.grantee = 0 AND acl.privilege_type = p.privilege_type
        )
        WHEN EXISTS (SELECT 1 FROM pg_roles existing_role WHERE existing_role.rolname = r.role_name)
          THEN has_table_privilege(r.role_name, format('%I.%I', 'public', t.table_name), p.privilege_type)
        ELSE false
      END AS effective_acl,
      EXISTS (
        SELECT 1
        FROM aclexplode(c.relacl) acl
        LEFT JOIN pg_roles grantee_role ON grantee_role.oid = acl.grantee
        WHERE ((acl.grantee = 0 AND r.role_name = 'PUBLIC') OR grantee_role.rolname = r.role_name)
          AND acl.privilege_type = p.privilege_type
          AND acl.is_grantable
      ) AS grantable_acl
    FROM target_tables t
    JOIN pg_class c ON c.relname = t.table_name
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    CROSS JOIN target_roles r
    CROSS JOIN target_privileges p
    ORDER BY t.table_name, r.role_name, p.privilege_type
  `);
  const matrix: Record<string, Record<RoleName, Record<string, { explicit: boolean; effective: boolean; grantable: boolean }>>> = {};
  for (const table of EDITORIAL_TABLES) matrix[table] = emptyPrivilegeRows();
  for (const row of rows) {
    const role = roleName(row.role_name);
    if (!matrix[row.table_name]) matrix[row.table_name] = emptyPrivilegeRows();
    matrix[row.table_name][role][row.privilege_type] = {
      explicit: row.explicit_acl,
      effective: row.effective_acl,
      grantable: row.grantable_acl
    };
  }
  return matrix;
}

async function readSchemaPrivileges(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ role_name: RoleName; privilege_type: SchemaPrivilege; effective_acl: boolean }>>(Prisma.sql`
    WITH target_roles(role_name) AS (VALUES ('PUBLIC'), ('anon'), ('authenticated')),
    target_privileges(privilege_type) AS (VALUES ('USAGE'), ('CREATE'))
    SELECT
      r.role_name,
      p.privilege_type,
      CASE
        WHEN r.role_name = 'PUBLIC' THEN EXISTS (
          SELECT 1
          FROM pg_namespace n, aclexplode(n.nspacl) acl
          WHERE n.nspname = 'public' AND acl.grantee = 0 AND acl.privilege_type = p.privilege_type
        )
        WHEN EXISTS (SELECT 1 FROM pg_roles existing_role WHERE existing_role.rolname = r.role_name)
          THEN has_schema_privilege(r.role_name, 'public', p.privilege_type)
        ELSE false
      END AS effective_acl
    FROM target_roles r
    CROSS JOIN target_privileges p
    ORDER BY r.role_name, p.privilege_type
  `);
  const matrix = emptyBoolMatrix(SCHEMA_PRIVILEGES);
  for (const row of rows) matrix[roleName(row.role_name)][schemaPrivilege(row.privilege_type)] = row.effective_acl;
  return matrix;
}

async function readInformationSchemaGrantCounts(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ role_name: RoleName; privilege_type: TablePrivilege; grant_count: bigint }>>(Prisma.sql`
    SELECT grantee AS role_name, privilege_type, COUNT(*) AS grant_count
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')
      AND grantee IN ('PUBLIC', 'anon', 'authenticated')
    GROUP BY grantee, privilege_type
    ORDER BY grantee, privilege_type
  `);
  const counts = emptyTablePrivilegeCountMatrix();
  for (const row of rows) counts[roleName(row.role_name)][tablePrivilege(row.privilege_type)] = Number(row.grant_count);
  return counts;
}

function tablePrivilege(value: string): TablePrivilege {
  if (value === "SELECT" || value === "INSERT" || value === "UPDATE" || value === "DELETE" || value === "TRUNCATE" || value === "REFERENCES" || value === "TRIGGER") return value;
  throw new Error("unexpected_table_privilege");
}

async function readSequencePrivileges(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ table_name: string; role_name: RoleName; privilege_type: SequencePrivilege; effective_acl: boolean }>>(Prisma.sql`
    WITH target_tables(table_name) AS (
      VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')
    ),
    sequences AS (
      SELECT DISTINCT table_ref.table_name, seq.relname AS sequence_name
      FROM target_tables table_ref
      JOIN pg_class tbl ON tbl.relname = table_ref.table_name
      JOIN pg_namespace tbl_ns ON tbl_ns.oid = tbl.relnamespace AND tbl_ns.nspname = 'public'
      JOIN pg_depend dep ON dep.refobjid = tbl.oid
      JOIN pg_class seq ON seq.oid = dep.objid AND seq.relkind = 'S'
      JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace AND seq_ns.nspname = 'public'
    ),
    target_roles(role_name) AS (VALUES ('PUBLIC'), ('anon'), ('authenticated')),
    target_privileges(privilege_type) AS (VALUES ('USAGE'), ('SELECT'), ('UPDATE'))
    SELECT
      s.table_name,
      r.role_name,
      p.privilege_type,
      CASE
        WHEN r.role_name = 'PUBLIC' THEN EXISTS (
          SELECT 1
          FROM pg_class seq
          JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace
          JOIN sequences owned_sequence ON owned_sequence.sequence_name = seq.relname
          CROSS JOIN aclexplode(seq.relacl) acl
          WHERE seq_ns.nspname = 'public' AND acl.grantee = 0 AND acl.privilege_type = p.privilege_type
        )
        WHEN EXISTS (SELECT 1 FROM pg_roles existing_role WHERE existing_role.rolname = r.role_name)
          THEN has_sequence_privilege(r.role_name, format('%I.%I', 'public', s.sequence_name), p.privilege_type)
        ELSE false
      END AS effective_acl
    FROM sequences s
    CROSS JOIN target_roles r
    CROSS JOIN target_privileges p
    ORDER BY s.table_name, r.role_name, p.privilege_type
  `);
  const matrix: Record<string, Record<RoleName, Record<string, number>>> = {};
  for (const table of EDITORIAL_TABLES) matrix[table] = emptyCountMatrix(SEQUENCE_PRIVILEGES);
  for (const row of rows) {
    const role = roleName(row.role_name);
    if (!matrix[row.table_name]) matrix[row.table_name] = emptyCountMatrix(SEQUENCE_PRIVILEGES);
    if (row.effective_acl) matrix[row.table_name][role][sequencePrivilege(row.privilege_type)] += 1;
  }
  return matrix;
}

async function readRlsPolicies(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ table_name: string; rls_enabled: boolean; rls_forced: boolean; policy_count: bigint; broad_policy_count: bigint; role_restricted_count: bigint }>>(Prisma.sql`
    WITH target_tables(table_name) AS (
      VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')
    )
    SELECT
      t.table_name,
      c.relrowsecurity AS rls_enabled,
      c.relforcerowsecurity AS rls_forced,
      COUNT(p.policyname) AS policy_count,
      COUNT(p.policyname) FILTER (WHERE 'public' = ANY(p.roles)) AS broad_policy_count,
      COUNT(p.policyname) FILTER (WHERE NOT ('public' = ANY(p.roles))) AS role_restricted_count
    FROM target_tables t
    JOIN pg_class c ON c.relname = t.table_name
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    LEFT JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = t.table_name
    GROUP BY t.table_name, c.relrowsecurity, c.relforcerowsecurity
    ORDER BY t.table_name
  `);
  const result: Record<string, { enabled: boolean; forced: boolean; policyCount: number; policyClass: PolicyClass }> = {};
  for (const row of rows) {
    const policyCount = Number(row.policy_count);
    result[row.table_name] = {
      enabled: row.rls_enabled,
      forced: row.rls_forced,
      policyCount,
      policyClass: classifyPolicy(row.rls_enabled, policyCount, Number(row.broad_policy_count), Number(row.role_restricted_count))
    };
  }
  return result;
}

async function readOwners(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ table_name: string; owner_class: OwnerClass }>>(Prisma.sql`
    WITH target_tables(table_name) AS (
      VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')
    )
    SELECT
      t.table_name,
      CASE
        WHEN r.rolname ILIKE '%service%' THEN 'SERVICE_ROLE'
        WHEN r.rolname ILIKE '%supabase%' OR r.rolname ILIKE '%postgres%' THEN 'PLATFORM_INTERNAL'
        WHEN r.rolsuper THEN 'DATABASE_OWNER'
        ELSE 'UNKNOWN_OWNER'
      END AS owner_class
    FROM target_tables t
    JOIN pg_class c ON c.relname = t.table_name
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    JOIN pg_roles r ON r.oid = c.relowner
    ORDER BY t.table_name
  `);
  return Object.fromEntries(rows.map((row) => [row.table_name, row.owner_class]));
}

async function readDefaultAcl(prisma: QueryClient, Prisma: PrismaSql): Promise<AnalysisReport["defaultAcl"]> {
  const rows = await prisma.$queryRaw<Array<{ objtype: string; role_name: RoleName; privilege_type: string; grant_count: bigint }>>(Prisma.sql`
    WITH current_owner(role_oid) AS (
      SELECT current_user::regrole::oid
    ),
    exploded AS (
      SELECT d.defaclobjtype, acl.grantee, acl.privilege_type
      FROM pg_default_acl d
      CROSS JOIN aclexplode(d.defaclacl) acl
      WHERE d.defaclrole = (SELECT role_oid FROM current_owner)
        AND (
          d.defaclnamespace = 'public'::regnamespace
          OR (d.defaclnamespace = 0::oid AND d.defaclobjtype = 'f')
        )
    ),
    target_roles(role_name, role_oid) AS (
      SELECT 'PUBLIC', 0::oid
      UNION ALL SELECT rolname, oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
    )
    SELECT
      e.defaclobjtype AS objtype,
      r.role_name,
      e.privilege_type,
      COUNT(*) AS grant_count
    FROM exploded e
    JOIN target_roles r ON r.role_oid = e.grantee
    GROUP BY e.defaclobjtype, r.role_name, e.privilege_type
    ORDER BY e.defaclobjtype, r.role_name, e.privilege_type
  `);
  const residual = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    WITH current_owner(role_oid) AS (
      SELECT current_user::regrole::oid
    )
    SELECT COUNT(*) AS count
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
  `);
  const tablePrivileges = emptyStringCountMatrix();
  const sequencePrivileges = emptyStringCountMatrix();
  const functionPrivileges = emptyStringCountMatrix();
  for (const row of rows) {
    const target = row.objtype === "r" ? tablePrivileges : row.objtype === "S" ? sequencePrivileges : functionPrivileges;
    target[roleName(row.role_name)][row.privilege_type] = Number(row.grant_count);
  }
  const futureRisk = Object.values(tablePrivileges).some((role) => Object.values(role).some((count) => count > 0)) || Object.values(sequencePrivileges).some((role) => Object.values(role).some((count) => count > 0));
  return {
    tablePrivileges,
    sequencePrivileges,
    functionPrivileges,
    outOfScopeGrants: Number(residual[0]?.count ?? 0),
    futureRisk,
    rootCause: futureRisk ? "DEFAULT_ACL" : "DATABASE_DEFAULT"
  };
}

async function readLegacyComparison(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ table_name: string; public_privileges: bigint; anon_privileges: bigint; authenticated_privileges: bigint; rls_enabled: boolean; policy_count: bigint }>>(Prisma.sql`
    WITH target_tables(table_name) AS (
      VALUES ('User'), ('AuditLog'), ('KnowledgeDocument'), ('ContentDraft')
    )
    SELECT
      t.table_name,
      COUNT(*) FILTER (WHERE acl.grantee = 0) AS public_privileges,
      COUNT(*) FILTER (WHERE grantee_role.rolname = 'anon') AS anon_privileges,
      COUNT(*) FILTER (WHERE grantee_role.rolname = 'authenticated') AS authenticated_privileges,
      c.relrowsecurity AS rls_enabled,
      (SELECT COUNT(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.table_name) AS policy_count
    FROM target_tables t
    JOIN pg_class c ON c.relname = t.table_name
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    LEFT JOIN LATERAL aclexplode(c.relacl) acl ON true
    LEFT JOIN pg_roles grantee_role ON grantee_role.oid = acl.grantee
    GROUP BY t.table_name, c.relrowsecurity
    ORDER BY t.table_name
  `);
  return rows.map((row) => ({
    tableName: row.table_name,
    publicPrivileges: Number(row.public_privileges),
    anonPrivileges: Number(row.anon_privileges),
    authenticatedPrivileges: Number(row.authenticated_privileges),
    rlsEnabled: row.rls_enabled,
    policyCount: Number(row.policy_count)
  }));
}

function buildRootCause(tablePrivileges: Record<string, Record<RoleName, Record<string, { explicit: boolean; effective: boolean; grantable: boolean }>>>, tablePrivilegeCounts: Record<RoleName, Record<TablePrivilege, number>>, informationSchemaGrantCounts: Record<RoleName, Record<TablePrivilege, number>>, defaultAcl: AnalysisReport["defaultAcl"]): AnalysisReport["rootCause"] {
  const privilegeTypes = Object.fromEntries(TABLE_PRIVILEGES.map((privilege) => [privilege, tablePrivilegeCounts.PUBLIC[privilege]]));
  const publicRows = Object.values(privilegeTypes).reduce((sum, count) => sum + count, 0);
  const informationSchemaPublicRows = Object.values(informationSchemaGrantCounts.PUBLIC).reduce((sum, count) => sum + count, 0);
  return {
    publicRows,
    informationSchemaPublicRows,
    publicRowsArePseudoRole: publicRows > 0,
    perTable: Object.fromEntries(EDITORIAL_TABLES.map((table) => [table, privilegesFor(tablePrivileges[table]?.PUBLIC ?? {}, "effective").length])),
    privilegeTypes,
    migrationSqlDirectGrant: migrationSqlContainsGrant(),
    defaultAclLikely: defaultAcl.futureRisk,
    hardeningRequired: publicRows > 0 || defaultAcl.futureRisk
  };
}

function countTablePrivileges(matrix: Record<string, Record<RoleName, Record<string, { explicit: boolean; effective: boolean; grantable: boolean }>>>) {
  const result = emptyTablePrivilegeCountMatrix();
  for (const table of Object.values(matrix)) {
    for (const role of ROLES) {
      for (const privilege of TABLE_PRIVILEGES) {
        if (table[role][privilege]?.effective) result[role][privilege] += 1;
      }
    }
  }
  return result;
}

function countMatrix(matrix: Record<string, Record<RoleName, Record<string, number>>>) {
  const result = emptySequencePrivilegeCountMatrix();
  for (const table of Object.values(matrix)) {
    for (const role of ROLES) {
      for (const privilege of SEQUENCE_PRIVILEGES) result[role][privilege] += table[role][privilege] ?? 0;
    }
  }
  return result;
}

function classifyPolicy(rlsEnabled: boolean, policyCount: number, broadPolicyCount: number, roleRestrictedCount: number): PolicyClass {
  if (!rlsEnabled && policyCount === 0) return "NO_POLICY";
  if (rlsEnabled && policyCount === 0) return "DENY_BY_DEFAULT_RLS";
  if (broadPolicyCount > 0) return "BROAD_POLICY";
  if (roleRestrictedCount > 0) return "ROLE_RESTRICTED_POLICY";
  return "UNKNOWN_POLICY";
}

function maxRisk(values: RiskClass[]): RiskClass {
  const order: Record<RiskClass, number> = {
    SAFE_NO_PUBLIC_ROLE_ACCESS: 0,
    LOW_SCHEMA_USAGE_ONLY: 1,
    MEDIUM_GRANTED_BUT_RLS_BLOCKED: 2,
    HIGH_DIRECT_READ: 3,
    CRITICAL_DIRECT_WRITE: 4,
    REVIEW_REQUIRED: 5
  };
  return values.reduce((highest, current) => (order[current] > order[highest] ? current : highest), "SAFE_NO_PUBLIC_ROLE_ACCESS");
}

function maxExposure(values: ExposureClass[]): ExposureClass {
  const order: Record<ExposureClass, number> = {
    NOT_EXPOSED_BY_PRIVILEGE: 0,
    EXPOSED_BUT_RLS_DENIED: 1,
    INDETERMINATE: 2,
    POTENTIALLY_READABLE: 3,
    POTENTIALLY_WRITABLE: 4
  };
  return values.reduce((highest, current) => (order[current] > order[highest] ? current : highest), "NOT_EXPOSED_BY_PRIVILEGE");
}

function privilegesFor(row: Record<string, { explicit: boolean; effective: boolean; grantable: boolean }>, field: "explicit" | "effective" | "grantable") {
  return TABLE_PRIVILEGES.filter((privilege) => row[privilege]?.[field]);
}

function boolPrivileges(row: Record<SchemaPrivilege, boolean>) {
  return SCHEMA_PRIVILEGES.filter((privilege) => row[privilege]);
}

function countPrivileges(row: Record<string, number>) {
  return Object.entries(row).filter(([, count]) => count > 0).map(([privilege]) => privilege);
}

function emptyPrivilegeRows() {
  const rows: Record<RoleName, Record<string, { explicit: boolean; effective: boolean; grantable: boolean }>> = {
    PUBLIC: {},
    anon: {},
    authenticated: {}
  };
  for (const role of ROLES) {
    for (const privilege of TABLE_PRIVILEGES) rows[role][privilege] = { explicit: false, effective: false, grantable: false };
  }
  return rows;
}

function emptyBoolMatrix(privileges: readonly SchemaPrivilege[]) {
  const matrix: Record<RoleName, Record<SchemaPrivilege, boolean>> = {
    PUBLIC: { USAGE: false, CREATE: false },
    anon: { USAGE: false, CREATE: false },
    authenticated: { USAGE: false, CREATE: false }
  };
  for (const role of ROLES) {
    for (const privilege of privileges) matrix[role][privilege] = false;
  }
  return matrix;
}

function emptyCountMatrix(privileges: readonly string[]) {
  const matrix: Record<RoleName, Record<string, number>> = {
    PUBLIC: {},
    anon: {},
    authenticated: {}
  };
  for (const role of ROLES) {
    for (const privilege of privileges) matrix[role][privilege] = 0;
  }
  return matrix;
}

function emptyTablePrivilegeCountMatrix(): Record<RoleName, Record<TablePrivilege, number>> {
  return {
    PUBLIC: { SELECT: 0, INSERT: 0, UPDATE: 0, DELETE: 0, TRUNCATE: 0, REFERENCES: 0, TRIGGER: 0 },
    anon: { SELECT: 0, INSERT: 0, UPDATE: 0, DELETE: 0, TRUNCATE: 0, REFERENCES: 0, TRIGGER: 0 },
    authenticated: { SELECT: 0, INSERT: 0, UPDATE: 0, DELETE: 0, TRUNCATE: 0, REFERENCES: 0, TRIGGER: 0 }
  };
}

function emptySequencePrivilegeCountMatrix(): Record<RoleName, Record<SequencePrivilege, number>> {
  return {
    PUBLIC: { USAGE: 0, SELECT: 0, UPDATE: 0 },
    anon: { USAGE: 0, SELECT: 0, UPDATE: 0 },
    authenticated: { USAGE: 0, SELECT: 0, UPDATE: 0 }
  };
}

function emptyStringCountMatrix(): Record<RoleName, Record<string, number>> {
  return { PUBLIC: {}, anon: {}, authenticated: {} };
}

function roleName(value: string): RoleName {
  if (value === "PUBLIC" || value === "anon" || value === "authenticated") return value;
  throw new Error("unexpected_role_name");
}

function schemaPrivilege(value: string): SchemaPrivilege {
  if (value === "USAGE" || value === "CREATE") return value;
  throw new Error("unexpected_schema_privilege");
}

function sequencePrivilege(value: string): SequencePrivilege {
  if (value === "USAGE" || value === "SELECT" || value === "UPDATE") return value;
  throw new Error("unexpected_sequence_privilege");
}

function verifyRollbackDump() {
  const exists = existsSync(DUMP_PATH);
  const sha256Match = exists && createHash("sha256").update(readFileSync(DUMP_PATH)).digest("hex") === EXPECTED_DUMP_SHA256;
  const bytesMatch = exists && statSync(DUMP_PATH).size === EXPECTED_DUMP_BYTES;
  const ignored = runCommand("git", ["check-ignore", "-v", "var"], { label: "git_check_ignore_var", env: {}, secrets: [] });
  return { exists, sha256Match, bytesMatch, gitIgnored: ignored.status === 0 };
}

function migrationChecksum() {
  return createHash("sha256").update(readFileSync(`prisma/postgresql/migrations/${EDITORIAL_MIGRATION}/migration.sql`)).digest("hex");
}

function hardeningMigrationChecksum() {
  return createHash("sha256").update(readFileSync(`prisma/postgresql/migrations/${HARDENING_MIGRATION}/migration.sql`)).digest("hex");
}

function migrationSqlContainsGrant() {
  const migrationSql = readFileSync(`prisma/postgresql/migrations/${EDITORIAL_MIGRATION}/migration.sql`, "utf8");
  return /\b(GRANT|REVOKE|ALTER\s+DEFAULT\s+PRIVILEGES|ENABLE\s+ROW\s+LEVEL\s+SECURITY|CREATE\s+POLICY)\b/i.test(migrationSql);
}

function localPostgresMigrations() {
  return readdirSync("prisma/postgresql/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(`prisma/postgresql/migrations/${entry.name}/migration.sql`)).length;
}

function safeReport(report: AnalysisReport) {
  return {
    target: report.target,
    migration: report.migration,
    publicTablePrivileges: report.tablePrivilegeCounts.PUBLIC,
    anonTablePrivileges: report.tablePrivilegeCounts.anon,
    authenticatedTablePrivileges: report.tablePrivilegeCounts.authenticated,
    schemaPrivileges: report.schemaPrivileges,
    informationSchemaGrantCounts: report.informationSchemaGrantCounts,
    sequencePrivileges: report.sequencePrivilegeCounts,
    rls: {
      enabledTables: report.tables.filter((table) => table.rlsEnabled).length,
      forcedTables: report.tables.filter((table) => table.rlsForced).length,
      policyProtectedTables: report.tables.filter((table) => table.policyCount > 0).length
    },
    tables: report.tables.map((table) => ({
      tableName: table.tableName,
      ownerClass: table.ownerClass,
      rlsEnabled: table.rlsEnabled,
      rlsForced: table.rlsForced,
      policyCount: table.policyCount,
      policyClass: table.policyClass,
      publicPrivileges: table.publicPrivileges,
      anonPrivileges: table.anonPrivileges,
      authenticatedPrivileges: table.authenticatedPrivileges,
      sequenceCount: table.sequenceCount,
      aclSource: table.aclSource,
      riskClass: table.riskClass,
      postgrestExposure: table.postgrestExposure,
      hardeningRequired: table.hardeningRequired
    })),
    defaultAcl: report.defaultAcl,
    legacyComparison: report.legacyComparison,
    rootCause: report.rootCause,
    immutability: { stable: report.immutability.stable },
    rollbackDump: report.rollbackDump,
    writes: report.writes
  };
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...fileEnv, ...process.env };
  assert.equal(env.EDITORIAL_STAGING_PRIVILEGE_ANALYSIS_APPROVED, "true", "editorial_staging_privilege_analysis_approval_required");
  for (const forbidden of ["EDITORIAL_STAGING_MIGRATION_APPROVED", "EDITORIAL_STAGING_SECURITY_HARDENING_APPROVED", "EDITORIAL_STAGING_BACKFILL_APPROVED", "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"] as const) {
    assert.notEqual(env[forbidden], "true", `${forbidden.toLowerCase()}_forbidden`);
  }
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

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

function withReadOnlyOptions(value: string) {
  const url = parsePostgresUrl(value);
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=5000");
  return url.toString();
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

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? sanitize(error.message, []) : "staging_editorial_privilege_analysis_failed");
    process.exitCode = 1;
  });
}
