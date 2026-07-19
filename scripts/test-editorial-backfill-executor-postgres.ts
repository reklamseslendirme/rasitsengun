import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { EditorialBackfillManifest } from "../lib/editorial/backfill-manifest";

const SOURCE_DUMP_PATH = path.join("var", "editorial-staging-migration-rollout", "rollback.dump");
const MANIFEST_PATH = path.join("var", "editorial-backfill-manifest-v1.json");
const MANIFEST_CHECKSUM_PATH = path.join("var", "editorial-backfill-manifest-v1.sha256");
const EXPECTED_SOURCE_DUMP_SHA256 = "9bdd63fa72e99c578d90cb8737bbdc257c639cac420b3b71237978df391ec554";
const EXPECTED_SOURCE_DUMP_BYTES = 137362;
const EXPECTED_MANIFEST_CHECKSUM = "15d4c8253dc148172b90af770c9eeb3d853ba665d83c9ea2d43d805490ed0120";
const EXPECTED_MANIFEST_BYTES = 92406;
const EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT = "d91131efd0141f44f60522c59eb9f661ee92fce7318d93333824ffd473285c5d";

const config = {
  image: "pgvector/pgvector:pg17",
  dbUser: "editorial_backfill_user",
  dbPassword: "editorial_backfill_password_2026",
  dbName: "rasit_editorial_backfill",
  restoreDbName: "rasit_editorial_backfill_restore",
  startPort: 55820,
  endPort: 55880
} as const;

type CommandResult = { stdout: string; stderr: string; status: number | null };
type Baseline = { migrations: number; publicCandidates: number; editorialTables: number; editorialRows: number };
async function main() {
  assertSafeAmbientEnvironment();
  assert.equal(process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED, undefined, "approval_must_be_runtime_only");
  const sourceDump = verifySourceDump();
  const manifest = verifyManifest();
  if (process.argv[2] === "worker") {
    await worker();
    return;
  }
  await parent(sourceDump, manifest);
}

async function parent(sourceDump: { sha256: string; bytes: number }, manifest: { checksum: string; bytes: number }) {
  const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-backfill-"));
  const tempDump = path.join(tempRoot, "rollback-copy.dump");
  const postBackfillDump = path.join(tempRoot, "post-backfill.dump");
  const containerName = `rasit-editorial-backfill-${randomBytes(4).toString("hex")}`;
  let port: number = config.startPort;
  let postgresClientGenerated = false;
  try {
    copyFileSync(SOURCE_DUMP_PATH, tempDump);
    assert.equal(fileSha256(tempDump), sourceDump.sha256, "temp_dump_checksum_mismatch");
    port = await chooseFreePort(config.startPort, config.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);

    prepareDisposable(containerName, config.dbName);
    restoreDump(containerName, config.dbName, tempDump);
    const baseline = readBaseline(containerName, config.dbName);
    assert.deepEqual(baseline, { migrations: 4, publicCandidates: 68, editorialTables: 0, editorialRows: 0 }, "baseline_mismatch");
    const databaseUrl = disposableUrl(port, config.dbName);
    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres_migrate_deploy");
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres_client_generate");
    postgresClientGenerated = true;
    const afterMigrations = readBaseline(containerName, config.dbName);
    assert.deepEqual(afterMigrations, { migrations: 6, publicCandidates: 68, editorialTables: 5, editorialRows: 0 }, "migration_state_mismatch");
    assertSecurityBaseline(containerName, config.dbName);

    const workerResult = runWorker(databaseUrl, "full");
    process.stdout.write(workerResult.stdout);
    process.stderr.write(workerResult.stderr);
    assert.equal(workerResult.status, 0, "full_worker_failed");

    writeFileSync(postBackfillDump, pgDump(containerName, config.dbName));
    prepareEmptyDatabase(containerName, config.restoreDbName);
    restoreDump(containerName, config.restoreDbName, postBackfillDump, false);
    const restoreUrl = disposableUrl(port, config.restoreDbName);
    const restoreWorker = runWorker(restoreUrl, "restore-noop");
    process.stdout.write(restoreWorker.stdout);
    process.stderr.write(restoreWorker.stderr);
    assert.equal(restoreWorker.status, 0, "restore_worker_failed");

    prepareDisposable(containerName, "rasit_editorial_backfill_resume");
    restoreDump(containerName, "rasit_editorial_backfill_resume", tempDump);
    const resumeUrl = disposableUrl(port, "rasit_editorial_backfill_resume");
    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], resumeUrl, "resume_migrate_deploy");
    const resumeWorker = runWorker(resumeUrl, "resume");
    process.stdout.write(resumeWorker.stdout);
    process.stderr.write(resumeWorker.stderr);
    assert.equal(resumeWorker.status, 0, "resume_worker_failed");

    prepareDisposable(containerName, "rasit_editorial_backfill_rollback");
    restoreDump(containerName, "rasit_editorial_backfill_rollback", tempDump);
    const rollbackUrl = disposableUrl(port, "rasit_editorial_backfill_rollback");
    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], rollbackUrl, "rollback_migrate_deploy");
    const rollbackWorker = runWorker(rollbackUrl, "rollback");
    process.stdout.write(rollbackWorker.stdout);
    process.stderr.write(rollbackWorker.stderr);
    assert.equal(rollbackWorker.status, 0, "rollback_worker_failed");

    prepareDisposable(containerName, "rasit_editorial_backfill_concurrency");
    restoreDump(containerName, "rasit_editorial_backfill_concurrency", tempDump);
    const concurrencyUrl = disposableUrl(port, "rasit_editorial_backfill_concurrency");
    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], concurrencyUrl, "concurrency_migrate_deploy");
    const concurrencyWorker = runWorker(concurrencyUrl, "concurrency");
    process.stdout.write(concurrencyWorker.stdout);
    process.stderr.write(concurrencyWorker.stderr);
    assert.equal(concurrencyWorker.status, 0, "concurrency_worker_failed");

    assert.equal(fileSha256(SOURCE_DUMP_PATH), sourceDump.sha256, "source_dump_changed");
    assert.equal(statSync(SOURCE_DUMP_PATH).size, sourceDump.bytes, "source_dump_size_changed");
    assert.equal(readFileSync(MANIFEST_CHECKSUM_PATH, "utf8").trim(), manifest.checksum, "manifest_checksum_file_changed");
    console.log(JSON.stringify({
      status: "pass",
      sourceDump,
      manifest,
      baseline,
      afterMigrations,
      securityBaseline: "pass",
      postBackfillDumpRestore: "pass",
      sourceArtifactsPreserved: true,
      realStagingConnections: 0
    }, null, 2));
  } finally {
    runCommand("docker", ["rm", "-f", containerName], { label: "container_cleanup", allowFailure: true });
    rmSync(tempRoot, { recursive: true, force: true });
    if (postgresClientGenerated) restoreSqliteClient();
    const remaining = runCommand("docker", ["ps", "-a", "--filter", `name=${containerName}`, "--format", "{{.Names}}"], { label: "verify_cleanup" }).stdout.trim();
    assert.equal(remaining, "", "container_cleanup_failed");
  }
}

async function worker() {
  const { PrismaClient } = await import("@prisma/client");
  const { executeEditorialBackfill, readEditorialCounts } = await import("../lib/editorial/backfill-executor");
  const { EditorialBackfillExecutorError } = await import("../lib/editorial/backfill-executor-errors");
  const database = new PrismaClient();
  const mode = process.argv[3] ?? "full";
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as EditorialBackfillManifest;
  try {
    process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
    if (mode === "full") {
      const result = await executeEditorialBackfill(database, baseInput(manifest));
      assertFinalCounts(result.finalCounts);
      const replay = await executeEditorialBackfill(database, baseInput(manifest));
      assert.equal(replay.createdCount, 0, "full_replay_should_be_noop");
      assert.equal(replay.alreadyAppliedCount, 68, "full_replay_already_applied_mismatch");
      console.log(JSON.stringify({ mode, created: result.createdCount, replayAlreadyApplied: replay.alreadyAppliedCount, batches: result.batches.length, counts: result.finalCounts }, null, 2));
    } else if (mode === "restore-noop") {
      const replay = await executeEditorialBackfill(database, baseInput(manifest));
      assert.equal(replay.createdCount, 0, "restore_replay_should_be_noop");
      assert.equal(replay.alreadyAppliedCount, 68, "restore_replay_already_applied_mismatch");
      assertFinalCounts(await readEditorialCounts(database));
      console.log(JSON.stringify({ mode, replayAlreadyApplied: replay.alreadyAppliedCount }, null, 2));
    } else if (mode === "resume") {
      const first = await executeEditorialBackfill(database, { ...baseInput(manifest), batchNumbers: [1, 2] });
      assert.equal(first.createdCount, 20, "resume_first_two_batches_mismatch");
      const resumed = await executeEditorialBackfill(database, baseInput(manifest));
      assert.equal(resumed.alreadyAppliedCount, 20, "resume_already_applied_mismatch");
      assert.equal(resumed.createdCount, 48, "resume_created_mismatch");
      assertFinalCounts(resumed.finalCounts);
      console.log(JSON.stringify({ mode, firstCreated: first.createdCount, resumedCreated: resumed.createdCount, alreadyApplied: resumed.alreadyAppliedCount }, null, 2));
    } else if (mode === "rollback") {
      await assert.rejects(
        () => executeEditorialBackfill(database, { ...baseInput(manifest), batchNumbers: [1], failAuditForBatch: 1 }),
        (error: unknown) => error instanceof EditorialBackfillExecutorError && error.code === "AUDIT_WRITE_FAILED"
      );
      assertZeroEditorial(await readEditorialCounts(database));
      await assert.rejects(
        () => executeEditorialBackfill(database, { ...baseInput(manifest), batchNumbers: [1], failAfterCreatesInBatch: 5 }),
        (error: unknown) => error instanceof EditorialBackfillExecutorError && error.code === "BATCH_TRANSACTION_FAILED"
      );
      assertZeroEditorial(await readEditorialCounts(database));
      const successful = await executeEditorialBackfill(database, { ...baseInput(manifest), batchNumbers: [1] });
      assert.equal(successful.createdCount, 10, "rollback_success_batch_mismatch");
      console.log(JSON.stringify({ mode, rollbackVerified: true, successfulBatchCreated: successful.createdCount }, null, 2));
    } else if (mode === "concurrency") {
      const firstClient = new PrismaClient();
      const secondClient = new PrismaClient();
      try {
        process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
        const settled = await Promise.allSettled([
          executeEditorialBackfill(firstClient, baseInput(manifest)),
          executeEditorialBackfill(secondClient, baseInput(manifest))
        ]);
        assert.equal(settled.filter((result) => result.status === "fulfilled").length >= 1, true, "concurrency_no_success");
        const counts = await readEditorialCounts(database);
        assertFinalCounts(counts);
        console.log(JSON.stringify({ mode, fulfilled: settled.filter((result) => result.status === "fulfilled").length, rejected: settled.filter((result) => result.status === "rejected").length, counts }, null, 2));
      } finally {
        await firstClient.$disconnect();
        await secondClient.$disconnect();
      }
    } else {
      throw new Error("unknown_worker_mode");
    }
  } finally {
    delete process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED;
    await database.$disconnect();
  }
}

function baseInput(manifest: EditorialBackfillManifest) {
  return {
    manifest,
    mode: "APPLY" as const,
    expectedManifestChecksum: EXPECTED_MANIFEST_CHECKSUM,
    expectedSourceSnapshotFingerprint: EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT
  };
}

function assertFinalCounts(counts: Awaited<ReturnType<typeof import("../lib/editorial/backfill-executor").readEditorialCounts>>) {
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

function assertZeroEditorial(counts: Awaited<ReturnType<typeof import("../lib/editorial/backfill-executor").readEditorialCounts>>) {
  assert.equal(counts.editorialItems, 0, "rollback_item_count_mismatch");
  assert.equal(counts.editorialRevisions, 0, "rollback_revision_count_mismatch");
  assert.equal(counts.editorialTargetLinks, 0, "rollback_target_count_mismatch");
  assert.equal(counts.editorialApprovals, 0, "rollback_approval_count_mismatch");
  assert.equal(counts.editorialPublications, 0, "rollback_publication_count_mismatch");
  assert.equal(counts.backfillAuditEvents, 0, "rollback_audit_count_mismatch");
}

function verifyManifest() {
  assert.ok(existsSync(MANIFEST_PATH), "manifest_missing");
  assert.ok(existsSync(MANIFEST_CHECKSUM_PATH), "manifest_checksum_missing");
  const bytes = statSync(MANIFEST_PATH).size;
  const checksum = readFileSync(MANIFEST_CHECKSUM_PATH, "utf8").trim();
  assert.equal(bytes, EXPECTED_MANIFEST_BYTES, "manifest_size_mismatch");
  assert.equal(checksum, EXPECTED_MANIFEST_CHECKSUM, "manifest_checksum_mismatch");
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as { entries?: unknown[]; batchCount?: unknown; sourceSnapshotFingerprint?: unknown; totalPublicCandidates?: unknown };
  assert.equal(manifest.entries?.length, 68, "manifest_entry_count_mismatch");
  assert.equal(manifest.batchCount, 7, "manifest_batch_count_mismatch");
  assert.equal(manifest.sourceSnapshotFingerprint, EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT, "manifest_source_snapshot_mismatch");
  assert.equal(manifest.totalPublicCandidates, 68, "manifest_public_count_mismatch");
  return { checksum, bytes };
}

function verifySourceDump() {
  assert.ok(existsSync(SOURCE_DUMP_PATH), "source_dump_missing");
  const sha256 = fileSha256(SOURCE_DUMP_PATH);
  const bytes = statSync(SOURCE_DUMP_PATH).size;
  assert.equal(sha256, EXPECTED_SOURCE_DUMP_SHA256, "source_dump_checksum_mismatch");
  assert.equal(bytes, EXPECTED_SOURCE_DUMP_BYTES, "source_dump_size_mismatch");
  return { sha256, bytes };
}

function readBaseline(containerName: string, databaseName: string): Baseline {
  const sql = `
    SELECT json_build_object(
      'migrations', (SELECT COUNT(*) FROM "_prisma_migrations"),
      'publicCandidates',
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "FAQ" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        COALESCE((SELECT COUNT(*) FROM "KnowledgeDocument" WHERE "isPublished" AND "deletedAt" IS NULL), 0),
      'editorialTables', (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')),
      'editorialRows', COALESCE((SELECT SUM(n_live_tup) FROM pg_stat_user_tables WHERE schemaname = 'public' AND relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')), 0)
    )::text
  `;
  const parsed: unknown = JSON.parse(runPsql(containerName, databaseName, sql).stdout.trim());
  assert.ok(isRecord(parsed), "baseline_json_invalid");
  return {
    migrations: numberField(parsed, "migrations"),
    publicCandidates: numberField(parsed, "publicCandidates"),
    editorialTables: numberField(parsed, "editorialTables"),
    editorialRows: numberField(parsed, "editorialRows")
  };
}

function assertSecurityBaseline(containerName: string, databaseName: string) {
  const tablePrivileges = numberSql(containerName, databaseName, `
    WITH tables(table_name) AS (VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink'))
    SELECT COUNT(*)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN tables t ON t.table_name = c.relname
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) a
    WHERE n.nspname = 'public'
      AND COALESCE(NULLIF(pg_get_userbyid(a.grantee), 'unknown (OID=0)'), 'PUBLIC') IN ('PUBLIC', 'anon', 'authenticated')
      AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
  `);
  const rls = numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink') AND c.relrowsecurity");
  const policies = numberSql(containerName, databaseName, "SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink')");
  assert.equal(tablePrivileges, 0, "editorial_table_privileges_not_zero");
  assert.equal(rls, 5, "editorial_rls_not_enabled");
  assert.equal(policies, 0, "editorial_policy_count_not_zero");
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
    const ready = runCommand("docker", ["exec", containerName, "pg_isready", "-h", "127.0.0.1", "-U", config.dbUser, "-d", config.dbName], { label: "pg_isready", allowFailure: true });
    if (ready.status === 0) return;
    await delay(1_000);
  }
  throw new Error("postgres_not_ready");
}

function prepareDisposable(containerName: string, databaseName: string) {
  if (databaseName !== config.dbName) {
    runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "dropdb", allowFailure: true });
    runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "createdb" });
  } else {
    const existing = runCommand("docker", ["exec", "-i", containerName, "psql", "-h", "127.0.0.1", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", "postgres", "-c", `SELECT 1 FROM pg_database WHERE datname = '${databaseName}'`], { label: "checkdb" }).stdout.trim();
    if (existing !== "1") runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "createdb" });
  }
  runPsql(containerName, databaseName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
  runPsql(containerName, databaseName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
}

function prepareEmptyDatabase(containerName: string, databaseName: string) {
  runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "dropdb", allowFailure: true });
  runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "createdb" });
}

function restoreDump(containerName: string, databaseName: string, dumpPath: string, dropPublicBeforeRestore = true) {
  if (dropPublicBeforeRestore) runPsql(containerName, databaseName, "DROP SCHEMA IF EXISTS public CASCADE");
  const result = runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "-h", "127.0.0.1", "-U", config.dbUser, "-d", databaseName], {
    label: "pg_restore",
    input: readFileSync(dumpPath)
  });
  assert.equal(result.status, 0, "pg_restore_failed");
}

function pgDump(containerName: string, databaseName: string) {
  return runCommandBuffer("docker", ["exec", "-i", containerName, "pg_dump", "--format=custom", "--no-owner", "--no-acl", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "pg_dump" });
}

function runWorker(databaseUrl: string, mode: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", "scripts/test-editorial-backfill-executor-postgres.ts", "worker", mode], {
    label: `worker_${mode}`,
    allowFailure: true,
    env: {
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      APP_ENV: "local",
      NODE_ENV: "test",
      PRESENTATION_MODE: "false",
      EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED: undefined
    },
    secrets: [databaseUrl]
  });
}

function runNpx(args: string[], databaseUrl: string, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" },
    secrets: [databaseUrl]
  });
}

function restoreSqliteClient() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite_prisma_generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined }
  });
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
  return `postgresql://${config.dbUser}:${config.dbPassword}@127.0.0.1:${port}/${databaseName}?schema=public`;
}

function numberSql(containerName: string, databaseName: string, sql: string) {
  return Number(runPsql(containerName, databaseName, sql).stdout.trim());
}

function runPsql(containerName: string, databaseName: string, sql: string) {
  return runCommand("docker", ["exec", "-i", containerName, "psql", "-h", "127.0.0.1", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", databaseName, "-c", sql], { label: "psql" });
}

function runCommand(
  command: string,
  args: string[],
  options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean; input?: Buffer; secrets?: readonly string[] } = { label: "command" }
): CommandResult {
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

function runCommandBuffer(command: string, args: string[], options: { label: string }) {
  const result = spawnSync(command, args, { cwd: process.cwd(), encoding: undefined });
  if (result.error) throw new Error(`${options.label}_failed:${result.error.message}`);
  if (typeof result.status === "number" && result.status !== 0) throw new Error(`${options.label}_failed:${sanitize(result.stderr.toString("utf8"), [])}`);
  return result.stdout;
}

function fileSha256(filePath: string) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function assertSafeAmbientEnvironment() {
  assert.equal(process.env.EDITORIAL_STAGING_BACKFILL_APPROVED, undefined, "staging_backfill_approval_forbidden");
  assert.equal(process.env.EDITORIAL_PRODUCTION_MIGRATION_APPROVED, undefined, "production_approval_forbidden");
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key}_remote_database_rejected`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberField(value: Record<string, unknown>, key: string) {
  const field = value[key];
  if (typeof field !== "number") throw new Error(`field_${key}_invalid`);
  return field;
}

function sanitize(value: string, secrets: readonly string[] = []) {
  let clean = value.replaceAll(config.dbPassword, "[redacted-test-password]");
  for (const secret of secrets) clean = clean.split(secret).join("[redacted]");
  return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message) : "editorial_backfill_executor_postgres_failed");
  process.exitCode = 1;
});
