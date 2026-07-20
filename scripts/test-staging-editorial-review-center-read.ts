import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";

type ModuleLoader = {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

const ENV_PATH = ".env.staging.local";
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const FORBIDDEN_FLAGS = [
  "EDITORIAL_STAGING_BACKFILL_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_REVISION_WRITE_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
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
type QueryClient = Pick<PrismaClientType, "$queryRaw" | "$disconnect">;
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
  legacyFingerprint: string;
  aclFingerprint: string;
  rlsFingerprint: string;
  defaultAclWarnings: number;
};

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
    const result = runNpx(["tsx", "scripts/test-staging-editorial-review-center-read.ts", "worker"], env, "staging_review_center_worker");
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    assert.equal(result.status, 0, "staging_review_center_worker_failed");
  } finally {
    if (generatedPostgresClient) runSqliteGenerate();
  }
}

async function worker(env: Env) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const {
    getReviewCenterDetail,
    listReviewCenterItems,
    parseReviewCenterFilters
  } = await import("../lib/editorial/review-center-query-service");
  const prisma = new PrismaClient({ datasources: { db: { url: withReadOnlyOptions(env.DIRECT_URL) } } });
  try {
    const before = await readSnapshot(prisma, Prisma);
    assert.equal(await postgresMajor(prisma, Prisma), 17, "staging_postgres_major_mismatch");
    assertBaseline(before);
    await assertSecurity(prisma, Prisma);

    const first = await listReviewCenterItems(parseReviewCenterFilters({ page: "1", pageSize: "20" }), prisma);
    const second = await listReviewCenterItems(parseReviewCenterFilters({ page: "2", pageSize: "20" }), prisma);
    const third = await listReviewCenterItems(parseReviewCenterFilters({ page: "3", pageSize: "20" }), prisma);
    const fourth = await listReviewCenterItems(parseReviewCenterFilters({ page: "4", pageSize: "20" }), prisma);
    const items = [...first.items, ...second.items, ...third.items, ...fourth.items];
    assert.equal(first.total, 68, "review_center_total_mismatch");
    assert.equal(items.length, 68, "review_center_pagination_mismatch");
    assert.equal(new Set(items.map((item) => item.editorialItemId)).size, 68, "review_center_duplicate_item");
    assert.deepEqual(countBy(items.map((item) => String(item.revisionNumber))), { "1": 67, "2": 1 }, "review_center_revision_distribution_mismatch");
    assert.ok(items.every((item) => item.publicHref !== null), "review_center_target_link_missing");
    assert.ok(items.every((item) => item.legalReapprovalRequired), "review_center_approval_empty_state_mismatch");
    assert.ok(items.every((item) => !item.publicationGate.publishReady), "review_center_publish_ready_mismatch");

    const family = countBy(items.map((item) => item.contentFamily));
    assert.deepEqual(family, { ARTICLE: 3, FAQ: 4, GLOSSARY_TERM: 6, PROGRAMMATIC_LANDING: 3, SERVICE_AREA: 52 }, "review_center_family_distribution_mismatch");
    assert.deepEqual(countBy(items.map((item) => item.workflowStatus)), { IN_REVIEW: 68 }, "review_center_status_distribution_mismatch");

    const filtered = await listReviewCenterItems(parseReviewCenterFilters({ family: "SERVICE_AREA", pageSize: "40" }), prisma);
    assert.equal(filtered.total, 52, "review_center_family_filter_mismatch");
    const searched = await listReviewCenterItems(parseReviewCenterFilters({ q: "hukuk", pageSize: "20" }), prisma);
    assert.ok(searched.total >= 0, "review_center_search_failed");
    const sorted = await listReviewCenterItems(parseReviewCenterFilters({ sort: "contentFamily", direction: "asc", pageSize: "20" }), prisma);
    assert.equal(sorted.items.length, 20, "review_center_sort_failed");
    const primaryItem = items.find((item) => item.revisionNumber === 2);
    assert.ok(primaryItem, "review_center_primary_revision_missing");
    assert.equal(primaryItem.revisionSource, "HUMAN", "review_center_primary_source_mismatch");
    assert.equal(primaryItem.contentScore, null, "review_center_primary_content_score_mismatch");
    assert.equal(primaryItem.uniquenessScore, null, "review_center_primary_uniqueness_score_mismatch");
    assert.equal(primaryItem.contentQualityLabel, "Yeniden Ölçüm Gerekli", "review_center_primary_content_label_mismatch");
    assert.equal(primaryItem.uniquenessQualityLabel, "Yeniden Ölçüm Gerekli", "review_center_primary_uniqueness_label_mismatch");
    const detail = await getReviewCenterDetail(primaryItem.editorialItemId, prisma);
    assert.equal(detail.revisionNumber, 2, "review_center_detail_revision_mismatch");
    assert.equal(detail.revisions.length, 2, "review_center_detail_history_mismatch");
    assert.equal(detail.approvalCount, 0, "review_center_detail_approval_mismatch");
    assert.equal(detail.publicationCount, 0, "review_center_detail_publication_mismatch");
    assert.ok(detail.content.length > 0, "review_center_detail_content_missing");

    const after = await readSnapshot(prisma, Prisma);
    assert.deepEqual(after, before, "staging_review_center_metadata_changed");
    console.log(JSON.stringify({
      status: "pass",
      target: "staging",
      fingerprint: "matched",
      postgresMajor: 17,
      baseline: {
        editorialItems: before.editorialItems,
        editorialRevisions: before.editorialRevisions,
        editorialTargetLinks: before.editorialTargetLinks,
        editorialApprovals: before.editorialApprovals,
        editorialPublications: before.editorialPublications,
        auditLogs: before.auditLogs,
        defaultAclWarnings: before.defaultAclWarnings
      },
      pagination: { pages: 4, total: first.total, readItems: items.length },
      familyDistribution: family,
      statusDistribution: countBy(items.map((item) => item.workflowStatus)),
      publicationReady: items.filter((item) => item.publicationGate.publishReady).length,
      legalReapprovalRequired: items.filter((item) => item.legalReapprovalRequired).length,
      sourceMissing: items.filter((item) => item.sourceMissing).length,
      filters: { serviceArea: filtered.total, searchSmoke: searched.total, sortSmoke: sorted.items.length },
      prePostMetadata: "unchanged",
      writes: 0
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

async function readSnapshot(prisma: QueryClient, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<Array<{
    applied_migrations: bigint;
    failed_migrations: bigint;
    editorial_items: bigint;
    editorial_revisions: bigint;
    editorial_target_links: bigint;
    editorial_approvals: bigint;
    editorial_publications: bigint;
    audit_logs: bigint;
    legacy_fingerprint: string;
    acl_fingerprint: string;
    rls_fingerprint: string;
    default_acl_warnings: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations") AS applied_migrations,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM "EditorialItem") AS editorial_items,
      (SELECT COUNT(*) FROM "EditorialRevision") AS editorial_revisions,
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS editorial_target_links,
      (SELECT COUNT(*) FROM "EditorialApproval") AS editorial_approvals,
      (SELECT COUNT(*) FROM "EditorialPublication") AS editorial_publications,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_logs,
      (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || marker, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, slug || ':' || "isPublished"::text AS marker FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug || ':' || "isPublished"::text || ':' || COALESCE("publishedAt"::text, '') FROM "Article"
          UNION ALL SELECT 'glossary', id, slug || ':' || "isPublished"::text FROM "GlossaryTerm"
          UNION ALL SELECT 'landing', id, slug || ':' || "isActive"::text || ':' || "indexMode"::text FROM "CityServiceLanding"
        ) critical
      ) AS legacy_fingerprint,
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
    legacyFingerprint: row.legacy_fingerprint,
    aclFingerprint: row.acl_fingerprint,
    rlsFingerprint: row.rls_fingerprint,
    defaultAclWarnings: Number(row.default_acl_warnings)
  };
}

function assertBaseline(snapshot: Snapshot) {
  assert.equal(snapshot.appliedMigrations, 6, "staging_applied_migration_mismatch");
  assert.equal(snapshot.failedMigrations, 0, "staging_failed_migration_detected");
  assert.equal(snapshot.pendingMigrations, 0, "staging_pending_migration_detected");
  assert.equal(snapshot.editorialItems, 68, "staging_editorial_item_mismatch");
  assert.equal(snapshot.editorialRevisions, 69, "staging_editorial_revision_mismatch");
  assert.equal(snapshot.editorialTargetLinks, 68, "staging_editorial_target_mismatch");
  assert.equal(snapshot.editorialApprovals, 0, "staging_editorial_approval_mismatch");
  assert.equal(snapshot.editorialPublications, 0, "staging_editorial_publication_mismatch");
  assert.equal(snapshot.auditLogs, 75, "staging_audit_log_mismatch");
  assert.equal(snapshot.defaultAclWarnings, 96, "staging_default_acl_warning_mismatch");
}

async function assertSecurity(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ rls_enabled: bigint; role_privileges: bigint; sequence_privileges: bigint }>>(Prisma.sql`
    WITH editorial_tables(table_name) AS (
      VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink')
    )
    SELECT
      (SELECT COUNT(*) FROM editorial_tables t JOIN pg_class c ON c.relname = t.table_name JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public' WHERE c.relrowsecurity) AS rls_enabled,
      (
        SELECT COUNT(*)
        FROM editorial_tables t
        JOIN pg_class c ON c.relname = t.table_name
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        LEFT JOIN LATERAL aclexplode(c.relacl) acl ON true
        LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
        WHERE acl.grantee = 0 OR grantee.rolname IN ('anon', 'authenticated')
      ) AS role_privileges,
      (
        SELECT COUNT(*)
        FROM pg_class seq
        JOIN pg_namespace n ON n.oid = seq.relnamespace AND n.nspname = 'public'
        LEFT JOIN LATERAL aclexplode(seq.relacl) acl ON true
        LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
        WHERE seq.relkind = 'S' AND (acl.grantee = 0 OR grantee.rolname IN ('anon', 'authenticated'))
      ) AS sequence_privileges
  `);
  const row = rows[0];
  assert.equal(Number(row?.rls_enabled ?? 0), 5, "staging_rls_mismatch");
  assert.equal(Number(row?.role_privileges ?? 0), 0, "staging_privilege_mismatch");
  assert.equal(Number(row?.sequence_privileges ?? 0), 0, "staging_sequence_privilege_mismatch");
}

async function postgresMajor(prisma: QueryClient, Prisma: PrismaSql) {
  const rows = await prisma.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`);
  return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000);
}

function countBy(values: readonly string[]) {
  return [...values].sort().reduce<Record<string, number>>((acc: Record<string, number>, value: string) => {
    acc[value] = (acc[value] ?? 0) + 1;
    return acc;
  }, {});
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const env = { ...parseEnv(readFileSync(ENV_PATH, "utf8")), ...process.env };
  assert.equal(env.EDITORIAL_STAGING_REVIEW_CENTER_READ_APPROVED, "true", "review_center_read_approval_required");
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
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=5000");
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

function localPostgresMigrations() {
  return readdirSync("prisma/postgresql/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(`prisma/postgresql/migrations/${entry.name}/migration.sql`)).length;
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
  for (const secret of secrets) {
    if (secret) clean = clean.split(secret).join("[redacted]");
  }
  return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? sanitize(error.message, []) : "staging_review_center_read_failed");
    process.exitCode = 1;
  });
}
