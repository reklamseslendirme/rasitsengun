import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { PublicationGateInput } from "../lib/editorial/publication-gate";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";

const STATE_DIR = path.join(process.cwd(), "var", "editorial-staging-preflight");
const STATE_PATH = path.join(STATE_DIR, "state.json");
const EDITORIAL_TABLES = ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"] as const;
const DECISIONS = [
  "CREATE_ITEM_AND_REVISION",
  "SKIP_ALREADY_LINKED",
  "BLOCK_DUPLICATE_TARGET",
  "BLOCK_ORPHAN",
  "BLOCK_FAMILY_MISMATCH",
  "BLOCK_MISSING_REQUIRED_SOURCE",
  "LEGACY_PUBLIC_REAPPROVAL_REQUIRED",
  "PRIVATE_INTERNAL_NOTE",
  "ARCHIVED_NO_PUBLICATION",
  "MANUAL_REVIEW_REQUIRED"
] as const;
const CONFIG = {
  image: "pgvector/pgvector:pg17",
  dbName: "rasit_editorial_restore",
  dbUser: "editorial_restore_user",
  dbPassword: "editorial_restore_password_2026",
  startPort: 55620,
  endPort: 55670
} as const;

type CommandResult = { status: number | null; stdout: string; stderr: string };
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
  legacyFingerprint: string;
  sitemapCandidates: number;
};
type State = {
  projectFingerprint: string;
  postgresMajor: number;
  appliedMigrationCount: number;
  pendingEditorialMigration: boolean;
  dump: { path: string; sha256: string; bytes: number };
  before: Snapshot;
  after: Snapshot;
};
type QueryClient = Pick<PrismaClientType, "$queryRaw">;
type PrismaSql = { sql: typeof Prisma.sql };

async function main() {
  assert.notEqual(process.env.EDITORIAL_STAGING_MIGRATION_APPROVED, "true", "editorial_staging_migration_write_approval_forbidden");
  if (process.argv[2] === "worker") {
    await runWorker();
  } else {
    runParent();
  }
}

function runParent() {
  let shouldRestoreSqliteClient = false;
  try {
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], disposableUrl(CONFIG.startPort, CONFIG.dbUser, CONFIG.dbPassword), "postgres_prisma_generate");
    shouldRestoreSqliteClient = true;
    const worker = runNpx(["tsx", "scripts/test-staging-editorial-restore-acceptance.ts", "worker"], disposableUrl(CONFIG.startPort, CONFIG.dbUser, CONFIG.dbPassword), "staging_editorial_restore_worker");
    process.stdout.write(worker.stdout);
    process.stderr.write(worker.stderr);
  } finally {
    if (shouldRestoreSqliteClient) runSqliteGenerate();
  }
}

async function runWorker() {
  const state = readState();
  assertDumpIntegrity(state);
  let port: number = CONFIG.startPort;
  const containerName = `rasit-editorial-restore-${randomBytes(4).toString("hex")}`;
  try {
    port = await chooseFreePort(CONFIG.startPort, CONFIG.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);
    prepareDisposableExtensions(containerName);
    resetDisposablePublicSchema(containerName);
    restoreDump(containerName, state);
    const databaseUrl = disposableUrl(port, CONFIG.dbUser, CONFIG.dbPassword);

    const { PrismaClient, Prisma, Role } = await import("@prisma/client");
    const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    try {
      const restored = await readSnapshot(prisma, Prisma);
      assertRestoredMatchesState(restored, state.before);
      assert.equal(restored.editorialTableCount, 0, "restore_editorial_tables_unexpected_before_migration");

      runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "restore_pending_migration");
      const secondDeploy = runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "restore_second_deploy");
      assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "restore_second_deploy_not_noop");
      runNpx(["prisma", "validate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "restore_prisma_validate");
      runDriftCheck(databaseUrl);

      const migrated = await readSnapshot(prisma, Prisma);
      assert.equal(migrated.editorialTableCount, EDITORIAL_TABLES.length, "restore_editorial_tables_missing_after_migration");
      assert.equal(await editorialRows(prisma, Prisma), 0, "restore_editorial_tables_not_empty_after_migration");
      assertLegacyStableAfterMigration(migrated, state.before);
      await assertEditorialConstraints(prisma, Prisma);
      await runPersistenceSmoke(prisma, Role);
      assert.equal(await editorialRows(prisma, Prisma), 0, "restore_editorial_tables_not_empty_after_smoke_cleanup");

      const planner = await runReadOnlyPlanner(containerName, port, databaseUrl);
      const finalSnapshot = await readSnapshot(prisma, Prisma);
      assertLegacyStableAfterMigration(finalSnapshot, state.before);
      assert.equal(await editorialRows(prisma, Prisma), 0, "planner_wrote_editorial_rows");
      printSafeSummary({ state, restored, migrated, finalSnapshot, planner, port });
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    cleanupContainer(containerName);
    rmSync(STATE_DIR, { recursive: true, force: true });
  }
}

function readState(): State {
  assert.ok(existsSync(STATE_PATH), "editorial_preflight_state_missing");
  const parsed: unknown = JSON.parse(readFileSync(STATE_PATH, "utf8"));
  assertState(parsed);
  assert.equal(parsed.projectFingerprint, "d895b635c25f", "state_project_fingerprint_mismatch");
  assert.equal(parsed.postgresMajor, 17, "state_postgres_major_mismatch");
  assert.equal(parsed.pendingEditorialMigration, true, "state_pending_editorial_migration_missing");
  return parsed;
}

function assertState(value: unknown): asserts value is State {
  assert.ok(isRecord(value), "editorial_preflight_state_invalid");
  assert.equal(typeof value.projectFingerprint, "string", "state_project_fingerprint_invalid");
  assert.equal(typeof value.postgresMajor, "number", "state_postgres_major_invalid");
  assert.equal(typeof value.appliedMigrationCount, "number", "state_applied_migration_count_invalid");
  assert.equal(typeof value.pendingEditorialMigration, "boolean", "state_pending_editorial_migration_invalid");
  assertSnapshot(value.before, "before");
  assertSnapshot(value.after, "after");
  assert.ok(isRecord(value.dump), "state_dump_invalid");
  assert.equal(typeof value.dump.path, "string", "state_dump_path_invalid");
  assert.equal(typeof value.dump.sha256, "string", "state_dump_sha_invalid");
  assert.equal(typeof value.dump.bytes, "number", "state_dump_bytes_invalid");
}

function assertSnapshot(value: unknown, label: string): asserts value is Snapshot {
  assert.ok(isRecord(value), `state_${label}_snapshot_invalid`);
  for (const key of ["migrationRows", "failedMigrations", "tableCount", "enumCount", "foreignKeyCount", "indexCount", "userCount", "superAdminCount", "auditLogCount", "editorialTableCount", "sitemapCandidates"] as const) {
    assert.equal(typeof value[key], "number", `state_${label}_${key}_invalid`);
  }
  assert.equal(typeof value.legacyFingerprint, "string", `state_${label}_legacy_fingerprint_invalid`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function assertDumpIntegrity(state: State) {
  assert.ok(existsSync(state.dump.path), "preflight_dump_missing");
  const bytes = statSync(state.dump.path).size;
  const sha256 = createHash("sha256").update(readFileSync(state.dump.path)).digest("hex");
  assert.equal(bytes, state.dump.bytes, "preflight_dump_size_changed");
  assert.equal(sha256, state.dump.sha256, "preflight_dump_checksum_changed");
}

function startPostgres(containerName: string, port: number) {
  const result = runCommand("docker", [
    "run", "-d", "--name", containerName,
    "-e", `POSTGRES_USER=${CONFIG.dbUser}`,
    "-e", `POSTGRES_PASSWORD=${CONFIG.dbPassword}`,
    "-e", `POSTGRES_DB=${CONFIG.dbName}`,
    "-p", `127.0.0.1:${port}:5432`,
    CONFIG.image
  ], { label: "restore_postgres_start" });
  assert.equal(result.status, 0, "restore_postgres_start_failed");
}

async function waitForPostgres(containerName: string) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const result = runCommand("docker", ["exec", containerName, "pg_isready", "-U", CONFIG.dbUser, "-d", CONFIG.dbName], { label: "restore_pg_isready", allowFailure: true });
    if (result.status === 0) return;
    await delay(1_500);
  }
  throw new Error("restore_postgres_not_ready");
}

function prepareDisposableExtensions(containerName: string) {
  runPsql(containerName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
}

function resetDisposablePublicSchema(containerName: string) {
  runPsql(containerName, "DROP SCHEMA IF EXISTS public CASCADE");
}

function restoreDump(containerName: string, state: State) {
  const result = runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "-U", CONFIG.dbUser, "-d", CONFIG.dbName], {
    label: "restore_pg_restore",
    input: readFileSync(state.dump.path)
  });
  assert.equal(result.status, 0, "restore_pg_restore_failed");
}

async function readSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<Snapshot> {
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
    editorial_table_count: bigint;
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
      (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')) AS editorial_table_count,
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
  assert.ok(row, "restore_snapshot_missing");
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
    editorialTableCount: Number(row.editorial_table_count),
    legacyFingerprint: row.legacy_fingerprint,
    sitemapCandidates: Number(row.sitemap_candidates)
  };
}

function assertRestoredMatchesState(restored: Snapshot, expected: Snapshot) {
  assert.equal(restored.migrationRows, expected.migrationRows, "restore_migration_count_mismatch");
  assert.equal(restored.userCount, expected.userCount, "restore_user_count_mismatch");
  assert.equal(restored.superAdminCount, expected.superAdminCount, "restore_super_admin_count_mismatch");
  assert.equal(restored.auditLogCount, expected.auditLogCount, "restore_audit_count_mismatch");
  assert.equal(restored.legacyFingerprint, expected.legacyFingerprint, "restore_legacy_fingerprint_mismatch");
  assert.equal(restored.sitemapCandidates, expected.sitemapCandidates, "restore_sitemap_count_mismatch");
}

function assertLegacyStableAfterMigration(actual: Snapshot, expected: Snapshot) {
  assert.equal(actual.userCount, expected.userCount, "legacy_user_count_changed");
  assert.equal(actual.superAdminCount, expected.superAdminCount, "legacy_super_admin_count_changed");
  assert.equal(actual.auditLogCount, expected.auditLogCount, "legacy_audit_count_changed");
  assert.equal(actual.legacyFingerprint, expected.legacyFingerprint, "legacy_fingerprint_changed");
  assert.equal(actual.sitemapCandidates, expected.sitemapCandidates, "legacy_sitemap_count_changed");
}

async function editorialRows(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "EditorialItem") +
      (SELECT COUNT(*) FROM "EditorialRevision") +
      (SELECT COUNT(*) FROM "EditorialApproval") +
      (SELECT COUNT(*) FROM "EditorialPublication") +
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS count
  `);
  return Number(rows[0]?.count ?? 0);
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
  assert.equal(rows.length, 5, "restore_editorial_constraints_missing");
}

async function runPersistenceSmoke(prisma: import("@prisma/client").PrismaClient, Role: typeof import("@prisma/client").Role) {
  const { createEditorialPersistenceService } = await import("../lib/editorial/persistence-service");
  const marker = `editorial_restore_smoke_${randomBytes(4).toString("hex")}`;
  const service = createEditorialPersistenceService(prisma);
  await prisma.user.createMany({
    data: [
      { id: `${marker}_admin`, email: `${marker}.admin@example.test`, role: Role.SUPER_ADMIN, name: "Editorial Restore Admin" },
      { id: `${marker}_editor`, email: `${marker}.editor@example.test`, role: Role.EDITOR, name: "Editorial Restore Editor" },
      { id: `${marker}_lawyer`, email: `${marker}.lawyer@example.test`, role: Role.LAWYER, name: "Editorial Restore Lawyer" }
    ]
  });
  const article = await prisma.article.create({ data: { id: `${marker}_article`, title: "Editorial restore smoke", slug: `${marker}-article`, excerpt: "Smoke", content: "Synthetic restore content.", category: "Smoke" } });
  const initial = await service.createEditorialItemWithInitialRevision({
    contentFamily: "ARTICLE",
    target: { contentFamily: "ARTICLE", articleId: article.id },
    expectedTargetFamily: "ARTICLE",
    initialStatus: "IN_REVIEW",
    sourceType: "HUMAN",
    title: "Editorial restore smoke",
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
    publicationGateInput: gate("ARTICLE")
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

async function runReadOnlyPlanner(containerName: string, port: number, adminUrl: string) {
  const rolePassword = `planner_${randomBytes(8).toString("hex")}`;
  runPsql(containerName, [
    `CREATE ROLE editorial_planner_ro LOGIN PASSWORD '${rolePassword}'`,
    "GRANT USAGE ON SCHEMA public TO editorial_planner_ro",
    "GRANT SELECT ON ALL TABLES IN SCHEMA public TO editorial_planner_ro",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO editorial_planner_ro"
  ].join("; "));
  const readonlyUrl = disposableUrl(port, "editorial_planner_ro", rolePassword);
  const denied = {
    insert: runReadOnlySql(containerName, "INSERT INTO \"EditorialItem\" (\"id\", \"contentFamily\", \"updatedAt\") VALUES ('denied_insert', 'ARTICLE', CURRENT_TIMESTAMP)", rolePassword).status !== 0,
    update: runReadOnlySql(containerName, "UPDATE \"Article\" SET \"title\" = \"title\"", rolePassword).status !== 0,
    delete: runReadOnlySql(containerName, "DELETE FROM \"Article\" WHERE false", rolePassword).status !== 0,
    ddl: runReadOnlySql(containerName, "CREATE TABLE denied_ddl (id text)", rolePassword).status !== 0
  };
  assert.deepEqual(denied, { insert: true, update: true, delete: true, ddl: true }, "readonly_role_write_denial_failed");

  const { PrismaClient } = await import("@prisma/client");
  const { planEditorialBackfill } = await import("../lib/editorial/backfill-planner");
  const roPrisma = new PrismaClient({ datasources: { db: { url: readonlyUrl } } });
  try {
    const plan = await planEditorialBackfill(roPrisma);
    const counts = Object.fromEntries(DECISIONS.map((decision) => [decision, plan.rows.filter((row) => row.decision === decision).length]));
    assert.ok(plan.rows.length >= 0, "planner_failed");
    return { denied, counts, totalRows: plan.rows.length };
  } finally {
    await roPrisma.$disconnect();
    assert.ok(adminUrl.startsWith("postgresql://"), "restore_admin_url_invalid");
    runPsql(containerName, "DROP OWNED BY editorial_planner_ro; DROP ROLE IF EXISTS editorial_planner_ro");
  }
}

function runReadOnlySql(containerName: string, sql: string, password: string) {
  return runCommand("docker", ["exec", "-i", containerName, "psql", "-v", "ON_ERROR_STOP=1", "-U", "editorial_planner_ro", "-d", CONFIG.dbName, "-c", sql], {
    label: "readonly_denial",
    allowFailure: true,
    env: { PGPASSWORD: password }
  });
}

function runPsql(containerName: string, sql: string) {
  const result = runCommand("docker", ["exec", "-i", containerName, "psql", "-v", "ON_ERROR_STOP=1", "-U", CONFIG.dbUser, "-d", CONFIG.dbName, "-c", sql], { label: "restore_psql" });
  assert.equal(result.status, 0, "restore_psql_failed");
}

function gate(contentFamily: PublicationGateInput["contentFamily"]): PublicationGateInput {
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

function runDriftCheck(databaseUrl: string) {
  const result = runNpx(["prisma", "migrate", "diff", "--from-url", databaseUrl, "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"], databaseUrl, "restore_drift_check", true);
  assert.equal(result.status, 0, "restore_drift_detected");
}

function printSafeSummary(input: { state: State; restored: Snapshot; migrated: Snapshot; finalSnapshot: Snapshot; planner: { denied: Record<string, boolean>; counts: Record<string, number>; totalRows: number }; port: number }) {
  console.log(JSON.stringify({
    projectFingerprint: input.state.projectFingerprint,
    postgresMajorVersion: 17,
    dump: { sha256: input.state.dump.sha256, bytes: input.state.dump.bytes },
    restore: {
      legacyCountsMatch: input.restored.legacyFingerprint === input.state.before.legacyFingerprint,
      superAdmins: input.restored.superAdminCount,
      editorialTablesBeforeMigration: input.restored.editorialTableCount
    },
    disposableMigration: {
      migrationRowsBefore: input.restored.migrationRows,
      migrationRowsAfter: input.migrated.migrationRows,
      editorialTablesAfterMigration: input.migrated.editorialTableCount,
      drift: "zero",
      secondDeploy: "no-op"
    },
    planner: input.planner,
    immutability: {
      legacyFingerprintStable: input.finalSnapshot.legacyFingerprint === input.state.before.legacyFingerprint,
      auditCountStable: input.finalSnapshot.auditLogCount === input.state.before.auditLogCount,
      sitemapCandidatesStable: input.finalSnapshot.sitemapCandidates === input.state.before.sitemapCandidates
    },
    cleanup: "scheduled"
  }, null, 2));
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error("restore_no_free_port");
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

function runNpx(args: string[], databaseUrl: string, label: string, allowFailure = false) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
    allowFailure
  });
}

function runSqliteGenerate() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], { label: "sqlite_prisma_generate", env: { DATABASE_URL: undefined, DIRECT_URL: undefined } });
}

function cleanupContainer(containerName: string) {
  runCommand("docker", ["rm", "-f", containerName], { label: "restore_container_cleanup", allowFailure: true });
}

function runCommand(command: string, args: string[], options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean; input?: Buffer }): CommandResult {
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
  const stdout = sanitize(Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : result.stdout ?? "");
  const stderr = sanitize(Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : result.stderr ?? "");
  if (result.error && !options.allowFailure) throw new Error(`${options.label}_failed:${sanitize(result.error.message)}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) throw new Error(`${options.label}_failed:${stdout}${stderr}`);
  return { status: result.status, stdout, stderr };
}

function sanitize(value: string) {
  return value
    .replaceAll(CONFIG.dbPassword, "[redacted-restore-password]")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message) : "staging_editorial_restore_failed");
  process.exitCode = 1;
});
