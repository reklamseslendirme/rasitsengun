import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";

const ENV_PATH = ".env.staging.local";
const STATE_DIR = path.join(process.cwd(), "var", "editorial-staging-preflight");
const STATE_PATH = path.join(STATE_DIR, "state.json");
const DUMP_PATH = path.join(STATE_DIR, "preflight.dump");
const PGPASS_PATH = path.join(STATE_DIR, "pgpass.conf");
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const EDITORIAL_MIGRATION = "20260717010000_add_editorial_workflow_persistence_foundation";

type CommandResult = { status: number | null; stdout: string; stderr: string };
type Env = Record<string, string | undefined> & {
  DATABASE_URL: string;
  DIRECT_URL: string;
  APP_ENV: string;
  STAGING_EXPECTED_HOST: string;
  STAGING_EXPECTED_DATABASE: string;
  STAGING_EXPECTED_PROJECT_REF: string;
};
type MetadataSnapshot = {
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
type LegacyBaseline = {
  cityServiceLanding: Record<string, number | string>;
  serviceArea: Record<string, number | string>;
  article: Record<string, number | string>;
  faq: Record<string, number | string>;
  glossaryTerm: Record<string, number | string>;
  knowledgeDocument: Record<string, number | string>;
  contentDraft: Record<string, number | string>;
};
type QueryClient = Pick<PrismaClientType, "$queryRaw">;
type PrismaSql = { sql: typeof Prisma.sql };
type PreflightState = {
  createdAt: string;
  projectFingerprint: string;
  postgresMajor: number;
  appliedMigrationCount: number;
  pendingEditorialMigration: boolean;
  dump: { path: string; sha256: string; bytes: number };
  before: MetadataSnapshot;
  after: MetadataSnapshot;
  legacy: LegacyBaseline;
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
  let shouldRestoreSqliteClient = false;
  try {
    resetStateDir();
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    shouldRestoreSqliteClient = true;
    const worker = runNpx(["tsx", "scripts/test-staging-editorial-preflight.ts", "worker"], env, "staging_editorial_preflight_worker");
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
  try {
    const postgresMajor = await readPostgresMajor(prisma, Prisma);
    assert.equal(postgresMajor, 17, "staging_postgres_major_mismatch");
    const before = await readMetadataSnapshot(prisma, Prisma);
    const migrations = await readMigrationState(prisma, Prisma);
    const legacy = await readLegacyBaseline(prisma, Prisma);

    assert.equal(before.failedMigrations, 0, "staging_failed_migration_detected");
    if (migrations.applied.includes(EDITORIAL_MIGRATION)) {
      assert.equal(before.editorialTableCount, 5, "staging_editorial_tables_missing_after_migration");
      assert.deepEqual(migrations.pending, [], "staging_pending_migration_unexpected_after_migration");
    } else {
      assert.equal(before.editorialTableCount, 0, "staging_editorial_tables_unexpected_before_migration");
      assert.deepEqual(migrations.pending, [EDITORIAL_MIGRATION], "staging_pending_migration_mismatch");
    }

    const dump = runPgDump(env);
    const after = await readMetadataSnapshot(prisma, Prisma);
    assert.deepEqual(after, before, "staging_metadata_changed_after_readonly_preflight");

    const state: PreflightState = {
      createdAt: new Date().toISOString(),
      projectFingerprint: EXPECTED_PROJECT_FINGERPRINT,
      postgresMajor,
      appliedMigrationCount: migrations.applied.length,
      pendingEditorialMigration: migrations.pending.includes(EDITORIAL_MIGRATION),
      dump,
      before,
      after,
      legacy
    };
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
    printSafeSummary(state);
  } finally {
    await prisma.$disconnect();
    safeRemove(PGPASS_PATH);
  }
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...fileEnv, ...process.env };
  assert.equal(env.EDITORIAL_STAGING_PREFLIGHT_APPROVED, "true", "editorial_staging_preflight_approval_required");
  assert.notEqual(env.EDITORIAL_STAGING_MIGRATION_APPROVED, "true", "editorial_staging_migration_write_approval_forbidden");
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

async function readMigrationState(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>(Prisma.sql`
    SELECT migration_name, finished_at, rolled_back_at
    FROM "_prisma_migrations"
    ORDER BY migration_name
  `);
  assert.ok(rows.every((row) => row.finished_at && !row.rolled_back_at), "staging_failed_migration_detected");
  const applied = rows.map((row) => row.migration_name);
  const local = localPostgresMigrations();
  const pending = local.filter((migration) => !applied.includes(migration));
  return { applied, pending };
}

async function readMetadataSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<MetadataSnapshot> {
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
  assert.ok(row, "staging_metadata_missing");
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

async function readLegacyBaseline(prisma: QueryClient, Prisma: PrismaSql): Promise<LegacyBaseline> {
  const rows = await prisma.$queryRaw<Array<{
    model: string;
    total: bigint;
    active_count: bigint;
    published_count: bigint;
    draft_count: bigint;
    archived_count: bigint;
    missing_author_count: bigint;
    missing_source_count: bigint;
    missing_content_score_count: bigint;
    missing_uniqueness_score_count: bigint;
    duplicate_slug_candidates: bigint;
    orphan_candidates: bigint;
    fingerprint: string;
  }>>(Prisma.sql`
    SELECT 'CityServiceLanding' AS model,
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE "isActive") AS active_count,
      COUNT(*) FILTER (WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode") AS published_count,
      COUNT(*) FILTER (WHERE NOT "isActive") AS draft_count,
      0::bigint AS archived_count,
      0::bigint AS missing_author_count,
      0::bigint AS missing_source_count,
      COUNT(*) FILTER (WHERE "contentScore" <= 0) AS missing_content_score_count,
      COUNT(*) FILTER (WHERE "uniquenessScore" <= 0) AS missing_uniqueness_score_count,
      (SELECT COUNT(*) FROM (SELECT "cityId", slug FROM "CityServiceLanding" GROUP BY "cityId", slug HAVING COUNT(*) > 1) d) AS duplicate_slug_candidates,
      COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "City" c WHERE c.id = "CityServiceLanding"."cityId") OR NOT EXISTS (SELECT 1 FROM "ServiceArea" s WHERE s.id = "CityServiceLanding"."serviceAreaId")) AS orphan_candidates,
      md5(COALESCE(string_agg(id || ':' || slug || ':' || "isActive"::text || ':' || "indexMode"::text, '|' ORDER BY id), '')) AS fingerprint
    FROM "CityServiceLanding"
    UNION ALL
    SELECT 'ServiceArea', COUNT(*), COUNT(*), COUNT(*) FILTER (WHERE "isPublished"), COUNT(*) FILTER (WHERE NOT "isPublished"), 0, 0, 0, 0, 0,
      (SELECT COUNT(*) FROM (SELECT slug FROM "ServiceArea" GROUP BY slug HAVING COUNT(*) > 1) d),
      0,
      md5(COALESCE(string_agg(id || ':' || slug || ':' || "isPublished"::text, '|' ORDER BY id), ''))
    FROM "ServiceArea"
    UNION ALL
    SELECT 'Article', COUNT(*), COUNT(*), COUNT(*) FILTER (WHERE "isPublished"), COUNT(*) FILTER (WHERE NOT "isPublished"), 0,
      COUNT(*) FILTER (WHERE "authorId" IS NULL), 0, 0, 0,
      (SELECT COUNT(*) FROM (SELECT slug FROM "Article" GROUP BY slug HAVING COUNT(*) > 1) d),
      COUNT(*) FILTER (WHERE "authorId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = "Article"."authorId")),
      md5(COALESCE(string_agg(id || ':' || slug || ':' || "isPublished"::text || ':' || COALESCE("authorId", ''), '|' ORDER BY id), ''))
    FROM "Article"
    UNION ALL
    SELECT 'FAQ', COUNT(*), COUNT(*), COUNT(*) FILTER (WHERE "isPublished"), COUNT(*) FILTER (WHERE NOT "isPublished"), 0, 0, 0, 0, 0,
      (SELECT COUNT(*) FROM (SELECT question FROM "FAQ" GROUP BY question HAVING COUNT(*) > 1) d),
      COUNT(*) FILTER (WHERE "serviceAreaId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "ServiceArea" s WHERE s.id = "FAQ"."serviceAreaId")),
      md5(COALESCE(string_agg(id || ':' || "isPublished"::text || ':' || COALESCE("serviceAreaId", ''), '|' ORDER BY id), ''))
    FROM "FAQ"
    UNION ALL
    SELECT 'GlossaryTerm', COUNT(*), COUNT(*), COUNT(*) FILTER (WHERE "isPublished"), COUNT(*) FILTER (WHERE NOT "isPublished"), 0, 0, 0, 0, 0,
      (SELECT COUNT(*) FROM (SELECT slug FROM "GlossaryTerm" GROUP BY slug HAVING COUNT(*) > 1) d),
      0,
      md5(COALESCE(string_agg(id || ':' || slug || ':' || "isPublished"::text, '|' ORDER BY id), ''))
    FROM "GlossaryTerm"
    UNION ALL
    SELECT 'KnowledgeDocument', COUNT(*), COUNT(*) FILTER (WHERE "deletedAt" IS NULL), COUNT(*) FILTER (WHERE "isPublished"), COUNT(*) FILTER (WHERE NOT "isPublished" AND "deletedAt" IS NULL), COUNT(*) FILTER (WHERE "deletedAt" IS NOT NULL),
      0,
      COUNT(*) FILTER (WHERE COALESCE("sourceName", '') = '' AND COALESCE("sourceUrl", '') = ''),
      0,
      0,
      (SELECT COUNT(*) FROM (SELECT slug FROM "KnowledgeDocument" GROUP BY slug HAVING COUNT(*) > 1) d),
      COUNT(*) FILTER (WHERE "categoryId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "KnowledgeCategory" c WHERE c.id = "KnowledgeDocument"."categoryId")),
      md5(COALESCE(string_agg(id || ':' || slug || ':' || "isPublished"::text || ':' || "sourceType"::text || ':' || COALESCE("deletedAt"::text, ''), '|' ORDER BY id), ''))
    FROM "KnowledgeDocument"
    UNION ALL
    SELECT 'ContentDraft', COUNT(*), COUNT(*), COUNT(*) FILTER (WHERE "publishedAt" IS NOT NULL), COUNT(*) FILTER (WHERE "publishedAt" IS NULL), 0, 0, 0, 0, 0, 0,
      COUNT(*) FILTER (WHERE "serviceAreaId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "ServiceArea" s WHERE s.id = "ContentDraft"."serviceAreaId")),
      md5(COALESCE(string_agg(id || ':' || "status"::text || ':' || "targetType"::text || ':' || COALESCE("publishedAt"::text, ''), '|' ORDER BY id), ''))
    FROM "ContentDraft"
  `);
  const baseline: LegacyBaseline = {
    cityServiceLanding: {},
    serviceArea: {},
    article: {},
    faq: {},
    glossaryTerm: {},
    knowledgeDocument: {},
    contentDraft: {}
  };
  for (const row of rows) {
    const value = {
      total: Number(row.total),
      active: Number(row.active_count),
      publishedLike: Number(row.published_count),
      draft: Number(row.draft_count),
      archived: Number(row.archived_count),
      missingAuthor: Number(row.missing_author_count),
      missingSource: Number(row.missing_source_count),
      missingContentScore: Number(row.missing_content_score_count),
      missingUniquenessScore: Number(row.missing_uniqueness_score_count),
      duplicateSlugCandidates: Number(row.duplicate_slug_candidates),
      orphanCandidates: Number(row.orphan_candidates),
      fingerprint: row.fingerprint
    };
    if (row.model === "CityServiceLanding") baseline.cityServiceLanding = value;
    else if (row.model === "ServiceArea") baseline.serviceArea = value;
    else if (row.model === "Article") baseline.article = value;
    else if (row.model === "FAQ") baseline.faq = value;
    else if (row.model === "GlossaryTerm") baseline.glossaryTerm = value;
    else if (row.model === "KnowledgeDocument") baseline.knowledgeDocument = value;
    else if (row.model === "ContentDraft") baseline.contentDraft = value;
  }
  return baseline;
}

function runPgDump(env: Env) {
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const port = directUrl.port || "5432";
  const password = decodeURIComponent(directUrl.password);
  const username = decodeURIComponent(directUrl.username);
  const database = databaseName(directUrl);
  const pgpass = `${directUrl.hostname}:${port}:${database}:${username}:${password}\n`;
  const containerName = `editorial-pgdump-${randomBytes(4).toString("hex")}`;
  const result = runCommand("docker", [
    "run", "--rm", "-i", "--name", containerName,
    "--env", "PGHOST", "--env", "PGPORT", "--env", "PGDATABASE", "--env", "PGUSER", "--env", "PGSSLMODE", "--env", "PGPASSFILE",
    "-v", `${path.resolve(STATE_DIR)}:/dump`,
    "pgvector/pgvector:pg17",
    "sh", "-lc", "umask 077; cat > /tmp/pgpass; PGPASSFILE=/tmp/pgpass pg_dump --format=custom --schema=public --exclude-extension=supabase_vault --exclude-schema=vault --no-owner --no-acl --file /dump/preflight.dump"
  ], {
    label: "staging_pg_dump",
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
  assert.equal(result.status, 0, "staging_pg_dump_failed");
  assert.ok(existsSync(DUMP_PATH), "staging_dump_missing");
  const bytes = statSync(DUMP_PATH).size;
  assert.ok(bytes > 0, "staging_dump_empty");
  const sha256 = createHash("sha256").update(readFileSync(DUMP_PATH)).digest("hex");
  return { path: DUMP_PATH, sha256, bytes };
}

function printSafeSummary(state: PreflightState) {
  const decisionCounts = {
    appliedMigrations: state.appliedMigrationCount,
    pendingEditorialMigration: state.pendingEditorialMigration,
    editorialTablesOnStaging: state.before.editorialTableCount,
    metadataImmutable: JSON.stringify(state.before) === JSON.stringify(state.after)
  };
  console.log(JSON.stringify({
    appEnv: "staging",
    databaseConfiguration: "configured",
    directConnection: "configured",
    expectedProjectFingerprint: "matched",
    projectFingerprint: state.projectFingerprint,
    postgresMajorVersion: state.postgresMajor,
    preflightApproval: "present",
    migrationWriteApproval: "absent",
    gitIgnore: "pass",
    migrationState: decisionCounts,
    metadata: {
      tables: state.before.tableCount,
      enums: state.before.enumCount,
      foreignKeys: state.before.foreignKeyCount,
      indexes: state.before.indexCount,
      users: state.before.userCount,
      superAdmins: state.before.superAdminCount,
      auditLogs: state.before.auditLogCount,
      sitemapCandidates: state.before.sitemapCandidates
    },
    legacyCounts: safeLegacyCounts(state.legacy),
    dump: { sha256: state.dump.sha256, bytes: state.dump.bytes }
  }, null, 2));
}

function safeLegacyCounts(legacy: LegacyBaseline) {
  return Object.fromEntries(Object.entries(legacy).map(([key, value]) => [key, Object.fromEntries(Object.entries(value).filter(([field]) => field !== "fingerprint"))]));
}

function withReadOnlyOptions(value: string) {
  const url = parsePostgresUrl(value);
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=5000");
  return url.toString();
}

function resetStateDir() {
  rmSync(STATE_DIR, { recursive: true, force: true });
  mkdirSync(STATE_DIR, { recursive: true });
}

function runSqliteGenerate() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite_prisma_generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined },
    secrets: []
  });
}

function runNpx(args: string[], env: Env, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env,
    secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_PROJECT_REF]
  });
}

function runCommand(command: string, args: string[], options: { label: string; env: Record<string, string | undefined>; secrets: readonly string[]; input?: string }): CommandResult {
  const childEnv = { ...process.env };
  for (const [key, value] of Object.entries(options.env)) {
    if (value === undefined) delete childEnv[key];
    else childEnv[key] = value;
  }
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: childEnv,
    input: options.input,
    encoding: "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitize(result.stdout ?? "", options.secrets);
  const stderr = sanitize(result.stderr ?? "", options.secrets);
  if (result.error) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets)}`);
  if (typeof result.status === "number" && result.status !== 0) throw new Error(`${options.label}_failed:${stdout}${stderr}`);
  return { status: result.status, stdout, stderr };
}

function localPostgresMigrations() {
  return readDirNames(path.join(process.cwd(), "prisma", "postgresql", "migrations")).filter((name) => name !== "migration_lock.toml").sort();
}

function readDirNames(directory: string) {
  return existsSync(directory) ? readdirSync(directory).filter((name) => existsSync(path.join(directory, name, "migration.sql"))) : [];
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

function sanitize(value: string, secrets: readonly string[]) {
  let clean = value;
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  return clean
    .replace(/connection to server at "[^"]+" \([^)]+\)/gi, "connection to server at [redacted]")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

function safeRemove(filePath: string) {
  rmSync(filePath, { force: true });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]") : "staging_editorial_preflight_failed");
  process.exitCode = 1;
});
