import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { EditorialBackfillManifest } from "../lib/editorial/backfill-manifest";

type ModuleLoader = { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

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
  dbUser: "editorial_revision_user",
  dbPassword: "editorial_revision_password_2026",
  dbName: "rasit_editorial_revision",
  restoreDbName: "rasit_editorial_revision_restore",
  startPort: 55920,
  endPort: 55980
} as const;

type CommandResult = { stdout: string; stderr: string; status: number | null };
type Baseline = { migrations: number; editorialItems: number; editorialRevisions: number; editorialTargetLinks: number; editorialApprovals: number; editorialPublications: number; auditEvents: number };

async function main() {
  assertSafeAmbientEnvironment();
  const sourceDump = verifySourceDump();
  const manifest = verifyManifest();
  if (process.argv[2] === "worker") {
    await worker();
    return;
  }
  await parent(sourceDump, manifest);
}

async function parent(sourceDump: { sha256: string; bytes: number }, manifest: { checksum: string; bytes: number }) {
  const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-revision-"));
  const tempDump = path.join(tempRoot, "rollback-copy.dump");
  const mutationDump = path.join(tempRoot, "post-revision.dump");
  const containerName = `rasit-editorial-revision-${randomBytes(4).toString("hex")}`;
  let generatedPostgresClient = false;
  try {
    copyFileSync(SOURCE_DUMP_PATH, tempDump);
    assert.equal(fileSha256(tempDump), sourceDump.sha256, "temp_dump_checksum_mismatch");
    const port = await chooseFreePort(config.startPort, config.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);
    prepareDisposable(containerName, config.dbName);
    restoreDump(containerName, config.dbName, tempDump);
    const databaseUrl = disposableUrl(port, config.dbName);
    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "revision_migrate_deploy");
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "revision_client_generate");
    generatedPostgresClient = true;
    assertSecurityBaseline(containerName, config.dbName);
    const backfill = runWorker(databaseUrl, "backfill");
    process.stdout.write(backfill.stdout);
    process.stderr.write(backfill.stderr);
    assert.equal(backfill.status, 0, "revision_backfill_worker_failed");
    const mutation = runWorker(databaseUrl, "mutation");
    process.stdout.write(mutation.stdout);
    process.stderr.write(mutation.stderr);
    assert.equal(mutation.status, 0, "revision_mutation_worker_failed");
    writeFileSync(mutationDump, pgDump(containerName, config.dbName));
    prepareEmptyDatabase(containerName, config.restoreDbName);
    restoreDump(containerName, config.restoreDbName, mutationDump, false);
    const restore = runWorker(disposableUrl(port, config.restoreDbName), "restore");
    process.stdout.write(restore.stdout);
    process.stderr.write(restore.stderr);
    assert.equal(restore.status, 0, "revision_restore_worker_failed");
    assertSecurityBaseline(containerName, config.restoreDbName);
    assert.equal(fileSha256(SOURCE_DUMP_PATH), sourceDump.sha256, "source_dump_changed");
    assert.equal(statSync(SOURCE_DUMP_PATH).size, sourceDump.bytes, "source_dump_size_changed");
    assert.equal(readFileSync(MANIFEST_CHECKSUM_PATH, "utf8").trim(), manifest.checksum, "manifest_checksum_file_changed");
    console.log(JSON.stringify({
      status: "pass",
      baseline: "68/68/68/0/0",
      mutationCounts: "68/69/68/0/0",
      restore: "pass",
      sourceArtifactsPreserved: true,
      realStagingWrites: 0
    }, null, 2));
  } finally {
    runCommand("docker", ["rm", "-f", containerName], { label: "container_cleanup", allowFailure: true });
    rmSync(tempRoot, { recursive: true, force: true });
    if (generatedPostgresClient) restoreSqliteClient();
    const remaining = runCommand("docker", ["ps", "-a", "--filter", `name=${containerName}`, "--format", "{{.Names}}"], { label: "verify_cleanup" }).stdout.trim();
    assert.equal(remaining, "", "container_cleanup_failed");
  }
}

async function worker() {
  const { PrismaClient, Role } = await import("@prisma/client");
  const { executeEditorialBackfill, readEditorialCounts } = await import("../lib/editorial/backfill-executor");
  const { createEditorialRevisionWorkflowService, assertEditorialRevisionMutationAllowed } = await import("../lib/editorial/revision-workflow-service");
  const { getReviewCenterDetail } = await import("../lib/editorial/review-center-query-service");
  const database = new PrismaClient();
  const mode = process.argv[3] ?? "";
  try {
    if (mode === "backfill") {
      process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED = "true";
      const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as EditorialBackfillManifest;
      const result = await executeEditorialBackfill(database, {
        manifest,
        mode: "APPLY",
        expectedManifestChecksum: EXPECTED_MANIFEST_CHECKSUM,
        expectedSourceSnapshotFingerprint: EXPECTED_SOURCE_SNAPSHOT_FINGERPRINT
      });
      assert.equal(result.createdCount, 68, "backfill_created_mismatch");
      assertFinalCounts(await readEditorialCounts(database), 68);
      console.log(JSON.stringify({ mode, status: "pass", counts: "68/68/68/0/0" }, null, 2));
      return;
    }
    if (mode === "restore") {
      const counts = await readCounts(database);
      assert.deepEqual(counts, { migrations: 6, editorialItems: 68, editorialRevisions: 69, editorialTargetLinks: 68, editorialApprovals: 0, editorialPublications: 0, auditEvents: 71 }, "restore_counts_mismatch");
      assert.equal(await revisionTwoCount(database), 1, "restore_revision_two_mismatch");
      console.log(JSON.stringify({ mode, status: "pass", counts: "68/69/68/0/0" }, null, 2));
      return;
    }
    if (mode !== "mutation") throw new Error("unknown_worker_mode");

    const service = createEditorialRevisionWorkflowService(database);
    const actor = await database.user.create({
      data: {
        id: "editorial_revision_disposable_actor",
        email: "editorial-revision-disposable@example.test",
        role: Role.ADMIN,
        name: "Editorial Revision Disposable Actor"
      },
      select: { id: true, role: true }
    });
    const forbiddenActor = await database.user.create({
      data: {
        id: "editorial_revision_disposable_client",
        email: "editorial-revision-client@example.test",
        role: Role.CLIENT,
        name: "Editorial Revision Client"
      },
      select: { id: true, role: true }
    });
    const baselineCounts = await readCounts(database);
    assert.deepEqual(baselineCounts, { migrations: 6, editorialItems: 68, editorialRevisions: 68, editorialTargetLinks: 68, editorialApprovals: 0, editorialPublications: 0, auditEvents: 68 }, "baseline_counts_mismatch");
    const legacyBefore = await legacyFingerprint(database);
    const selected = await selectItem(database, 0);
    const revisionOneFingerprint = await currentRevisionFingerprint(database, selected.itemId, 1);
    const baseContext = {
      actor: { userId: actor.id, role: actor.role },
      originVerified: true,
      csrfVerified: true,
      environment: { env: { NODE_ENV: "test", APP_ENV: "local", EDITORIAL_REVISION_MUTATIONS_ENABLED: "true" }, databaseUrl: process.env.DATABASE_URL }
    };

    assertEditorialRevisionMutationAllowed(baseContext, "revision_create");
    await rejectsRevision(() => assertEditorialRevisionMutationAllowed({ ...baseContext, originVerified: false }, "revision_create"), "INVALID_INPUT");
    await rejectsRevision(() => assertEditorialRevisionMutationAllowed({ ...baseContext, csrfVerified: false }, "revision_create"), "INVALID_INPUT");
    await rejectsRevision(() => assertEditorialRevisionMutationAllowed({ ...baseContext, actor: { userId: forbiddenActor.id, role: forbiddenActor.role } }, "revision_create"), "ACTOR_ROLE_NOT_ALLOWED");
    await rejectsRevision(() => assertEditorialRevisionMutationAllowed({ ...baseContext, environment: { env: { NODE_ENV: "test", APP_ENV: "local" }, databaseUrl: process.env.DATABASE_URL } }, "revision_create"), "FEATURE_DISABLED");
    await rejectsRevision(() => assertEditorialRevisionMutationAllowed({ ...baseContext, environment: { env: { NODE_ENV: "production", APP_ENV: "local", EDITORIAL_REVISION_MUTATIONS_ENABLED: "true" }, databaseUrl: process.env.DATABASE_URL } }, "revision_create"), "PRODUCTION_MUTATION_BLOCKED");
    await rejectsRevision(() => assertEditorialRevisionMutationAllowed({ ...baseContext, environment: { env: { NODE_ENV: "test", APP_ENV: "staging", EDITORIAL_REVISION_MUTATIONS_ENABLED: "true" }, databaseUrl: "postgresql://example.supabase.test/[redacted]" } }, "revision_create"), "REMOTE_STAGING_MUTATION_BLOCKED");

    await rejectsRevision(() => service.requestEditorialChanges({ itemId: selected.itemId, expectedItemVersion: selected.version, expectedCurrentRevisionNumber: 1, reason: "short", idempotencyKey: "revision:bad-reason", context: baseContext }), "INVALID_INPUT");
    const changes = await service.requestEditorialChanges({
      itemId: selected.itemId,
      expectedItemVersion: selected.version,
      expectedCurrentRevisionNumber: 1,
      reason: "Disposable acceptance change request reason.",
      idempotencyKey: "changes:revision-workflow-a",
      context: baseContext
    });
    assert.equal(changes.status, "CHANGES_REQUESTED", "changes_status_mismatch");
    assert.equal(changes.version, selected.version + 1, "changes_version_mismatch");
    assert.equal((await readCounts(database)).editorialRevisions, 68, "changes_should_not_create_revision");
    const replay = await service.requestEditorialChanges({
      itemId: selected.itemId,
      expectedItemVersion: selected.version,
      expectedCurrentRevisionNumber: 1,
      reason: "Disposable acceptance change request reason.",
      idempotencyKey: "changes:revision-workflow-a",
      context: baseContext
    });
    assert.equal(replay.replayed, true, "changes_replay_mismatch");
    await rejectsRevision(() => service.requestEditorialChanges({
      itemId: selected.itemId,
      expectedItemVersion: selected.version,
      expectedCurrentRevisionNumber: 1,
      reason: "Disposable acceptance change request reason changed.",
      idempotencyKey: "changes:revision-workflow-a",
      context: baseContext
    }), "IDEMPOTENCY_CONFLICT");

    const human = await service.createHumanEditorialRevision({
      itemId: selected.itemId,
      expectedItemVersion: changes.version,
      expectedCurrentRevisionNumber: 1,
      title: "Disposable human revision title",
      summary: "Disposable human revision summary.",
      content: "Disposable human revision content with enough safe text to pass validation and demonstrate append only workflow.",
      changeSummary: "Disposable human revision change summary.",
      idempotencyKey: "human:revision-workflow-a",
      context: baseContext
    });
    assert.equal(human.status, "IN_REVIEW", "human_status_mismatch");
    assert.equal(human.currentRevisionNumber, 2, "human_current_revision_mismatch");
    assert.equal(await currentRevisionFingerprint(database, selected.itemId, 1), revisionOneFingerprint, "revision_one_changed");
    const createdRevision = await database.editorialRevision.findFirstOrThrow({
      where: { editorialItemId: selected.itemId, revisionNumber: 2 },
      select: { sourceType: true, contentScore: true, uniquenessScore: true, structuredMetadata: true }
    });
    assert.equal(createdRevision.sourceType, "HUMAN", "human_source_mismatch");
    assert.equal(createdRevision.contentScore, null, "human_content_score_not_null");
    assert.equal(createdRevision.uniquenessScore, null, "human_uniqueness_score_not_null");
    assert.ok(JSON.stringify(createdRevision.structuredMetadata).includes("PENDING_REMEASUREMENT"), "pending_score_metadata_missing");
    const detail = await getReviewCenterDetail(selected.itemId, database);
    assert.equal(detail.revisionNumber, 2, "review_center_current_revision_two");
    assert.equal(detail.revisions.length, 2, "review_center_revision_history_mismatch");
    assert.equal(detail.publicationGate.publishReady, false, "publication_ready_should_be_false");
    assert.equal(detail.legalReapprovalRequired, true, "legal_reapproval_should_remain_required");

    await rejectsRevision(() => service.createHumanEditorialRevision({ itemId: selected.itemId, expectedItemVersion: changes.version, expectedCurrentRevisionNumber: 1, title: "Disposable stale revision title", summary: null, content: "Disposable stale content with enough safe words to pass validation and fail on stale version.", changeSummary: "Disposable stale change summary.", idempotencyKey: "human:revision-stale-a", context: baseContext }), "EDITORIAL_CONFLICT");
    await rejectsRevision(() => service.createHumanEditorialRevision({ itemId: selected.itemId, expectedItemVersion: human.version, expectedCurrentRevisionNumber: 1, title: "Disposable stale revision title", summary: null, content: "Disposable stale content with enough safe words to pass validation and fail on stale revision.", changeSummary: "Disposable stale change summary.", idempotencyKey: "human:revision-stale-b", context: baseContext }), "REVISION_CONFLICT");
    await rejectsRevision(() => service.createHumanEditorialRevision({ itemId: selected.itemId, expectedItemVersion: human.version, expectedCurrentRevisionNumber: 2, title: "Disposable XSS title", summary: null, content: "Safe beginning <script>alert(1)</script> with enough words to pass length validation.", changeSummary: "Disposable unsafe content summary.", idempotencyKey: "human:revision-xss", context: baseContext }), "INVALID_INPUT");

    const concurrentItem = await selectItem(database, 1);
    const concurrentInputs = [0, 1].map((index) => service.createHumanEditorialRevision({
      itemId: concurrentItem.itemId,
      expectedItemVersion: concurrentItem.version,
      expectedCurrentRevisionNumber: 1,
      title: `Disposable concurrent revision ${index}`,
      summary: null,
      content: `Disposable concurrent revision ${index} content with enough safe words to pass validation and exercise optimistic concurrency.`,
      changeSummary: `Disposable concurrent summary ${index}.`,
      idempotencyKey: `human:revision-concurrent-${index}`,
      context: baseContext
    }));
    const concurrent = await Promise.allSettled(concurrentInputs);
    assert.equal(concurrent.filter((entry) => entry.status === "fulfilled").length, 1, "concurrent_revision_success_mismatch");
    assert.equal(await database.editorialRevision.count({ where: { editorialItemId: concurrentItem.itemId, revisionNumber: 2 } }), 1, "concurrent_revision_two_mismatch");
    assert.equal(await database.editorialRevision.count({ where: { editorialItemId: concurrentItem.itemId, revisionNumber: 3 } }), 0, "concurrent_revision_three_created");

    const changesItem = await selectItem(database, 2);
    const parallelChanges = [0, 1].map((index) => service.requestEditorialChanges({
      itemId: changesItem.itemId,
      expectedItemVersion: changesItem.version,
      expectedCurrentRevisionNumber: 1,
      reason: `Disposable parallel changes request reason ${index}.`,
      idempotencyKey: `changes:revision-concurrent-${index}`,
      context: baseContext
    }));
    const changesSettled = await Promise.allSettled(parallelChanges);
    assert.equal(changesSettled.filter((entry) => entry.status === "fulfilled").length, 1, "concurrent_changes_success_mismatch");
    assert.equal(await database.editorialRevision.count({ where: { editorialItemId: changesItem.itemId } }), 1, "concurrent_changes_revision_created");

    await database.$transaction(async (tx) => {
      await tx.auditLog.deleteMany({
        where: {
          entityType: "EditorialItem",
          entityId: { in: [concurrentItem.itemId, changesItem.itemId] },
          action: { in: ["editorial.changes_requested", "editorial.revision_created", "editorial.resubmitted_for_review"] }
        }
      });
      await tx.editorialRevision.deleteMany({ where: { editorialItemId: concurrentItem.itemId, revisionNumber: { gt: 1 } } });
      await tx.editorialItem.update({ where: { id: concurrentItem.itemId }, data: { workflowStatus: "IN_REVIEW", currentRevisionNumber: 1, version: concurrentItem.version } });
      await tx.editorialItem.update({ where: { id: changesItem.itemId }, data: { workflowStatus: "IN_REVIEW", currentRevisionNumber: 1, version: changesItem.version } });
    });

    const finalCounts = await readCounts(database);
    assert.deepEqual(finalCounts, { migrations: 6, editorialItems: 68, editorialRevisions: 69, editorialTargetLinks: 68, editorialApprovals: 0, editorialPublications: 0, auditEvents: 71 }, "final_counts_mismatch");
    assert.equal(await legacyFingerprint(database), legacyBefore, "legacy_fingerprint_changed");
    assertNoRawAuditMetadata(await database.auditLog.findMany({ where: { action: { startsWith: "editorial." } }, select: { metadata: true } }));
    console.log(JSON.stringify({
      mode,
      status: "pass",
      baseline: "68/68/68/0/0",
      final: "68/69/68/0/0",
      idempotency: "pass",
      concurrency: "pass",
      legacyUnchanged: true
    }, null, 2));
  } finally {
    delete process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED;
    await database.$disconnect();
  }
}

function assertFinalCounts(counts: Awaited<ReturnType<typeof import("../lib/editorial/backfill-executor").readEditorialCounts>>, expectedRevisions: number) {
  assert.equal(counts.editorialItems, 68, "item_count_mismatch");
  assert.equal(counts.editorialRevisions, expectedRevisions, "revision_count_mismatch");
  assert.equal(counts.editorialTargetLinks, 68, "target_link_count_mismatch");
  assert.equal(counts.editorialApprovals, 0, "approval_count_mismatch");
  assert.equal(counts.editorialPublications, 0, "publication_count_mismatch");
}

async function readCounts(database: { editorialItem: { count: () => Promise<number> }; editorialRevision: { count: () => Promise<number> }; editorialTargetLink: { count: () => Promise<number> }; editorialApproval: { count: () => Promise<number> }; editorialPublication: { count: () => Promise<number> }; auditLog: { count: (args: { where: { action: { startsWith: string } } }) => Promise<number> }; $queryRaw: <T>(query: TemplateStringsArray) => Promise<T> }): Promise<Baseline> {
  const migrations = await database.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM "_prisma_migrations"`;
  return {
    migrations: Number(migrations[0]?.count ?? 0),
    editorialItems: await database.editorialItem.count(),
    editorialRevisions: await database.editorialRevision.count(),
    editorialTargetLinks: await database.editorialTargetLink.count(),
    editorialApprovals: await database.editorialApproval.count(),
    editorialPublications: await database.editorialPublication.count(),
    auditEvents: await database.auditLog.count({ where: { action: { startsWith: "editorial." } } })
  };
}

async function selectItem(database: { editorialItem: { findMany: (args: { where: { workflowStatus: "IN_REVIEW"; currentRevisionNumber: 1 }; orderBy: { id: "asc" }; skip: number; take: number; select: { id: true; version: true } }) => Promise<Array<{ id: string; version: number }>> } }, skip: number) {
  const rows = await database.editorialItem.findMany({ where: { workflowStatus: "IN_REVIEW", currentRevisionNumber: 1 }, orderBy: { id: "asc" }, skip, take: 1, select: { id: true, version: true } });
  const row = rows[0];
  assert.ok(row, "test_item_missing");
  return { itemId: row.id, version: row.version };
}

async function currentRevisionFingerprint(database: { editorialRevision: { findUniqueOrThrow: (args: { where: { editorialItemId_revisionNumber: { editorialItemId: string; revisionNumber: number } }; select: { title: true; summary: true; content: true; contentHash: true; structuredMetadata: true } }) => Promise<{ title: string; summary: string | null; content: string; contentHash: string; structuredMetadata: unknown }> } }, itemId: string, revisionNumber: number) {
  const revision = await database.editorialRevision.findUniqueOrThrow({
    where: { editorialItemId_revisionNumber: { editorialItemId: itemId, revisionNumber } },
    select: { title: true, summary: true, content: true, contentHash: true, structuredMetadata: true }
  });
  return createHash("sha256").update(JSON.stringify(revision)).digest("hex");
}

async function revisionTwoCount(database: { editorialRevision: { count: (args: { where: { revisionNumber: 2; sourceType: "HUMAN" } }) => Promise<number> } }) {
  return database.editorialRevision.count({ where: { revisionNumber: 2, sourceType: "HUMAN" } });
}

async function legacyFingerprint(database: { serviceArea: { findMany: (args: { orderBy: { id: "asc" }; select: { id: true; slug: true; isPublished: true } }) => Promise<unknown> }; article: { findMany: (args: { orderBy: { id: "asc" }; select: { id: true; slug: true; isPublished: true; publishedAt: true } }) => Promise<unknown> }; glossaryTerm: { findMany: (args: { orderBy: { id: "asc" }; select: { id: true; slug: true; isPublished: true } }) => Promise<unknown> }; cityServiceLanding: { findMany: (args: { orderBy: { id: "asc" }; select: { id: true; slug: true; isActive: true; indexMode: true } }) => Promise<unknown> } }) {
  const snapshot = {
    services: await database.serviceArea.findMany({ orderBy: { id: "asc" }, select: { id: true, slug: true, isPublished: true } }),
    articles: await database.article.findMany({ orderBy: { id: "asc" }, select: { id: true, slug: true, isPublished: true, publishedAt: true } }),
    glossary: await database.glossaryTerm.findMany({ orderBy: { id: "asc" }, select: { id: true, slug: true, isPublished: true } }),
    landings: await database.cityServiceLanding.findMany({ orderBy: { id: "asc" }, select: { id: true, slug: true, isActive: true, indexMode: true } })
  };
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

function assertNoRawAuditMetadata(rows: Array<{ metadata: unknown }>) {
  const text = JSON.stringify(rows);
  assert.equal(text.includes("Disposable human revision content"), false, "audit_contains_content");
  assert.equal(text.includes("Disposable acceptance change request reason."), false, "audit_contains_reason");
}

async function rejectsRevision(operation: () => unknown | Promise<unknown>, code: InstanceType<typeof import("../lib/editorial/revision-workflow-errors").EditorialRevisionWorkflowError>["code"]) {
  await assert.rejects(async () => operation(), (error: unknown) => error instanceof Error && "code" in error && error.code === code);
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

function assertSecurityBaseline(containerName: string, databaseName: string) {
  const tablePrivileges = numberSql(containerName, databaseName, `
    WITH tables(table_name) AS (VALUES ('EditorialItem'), ('EditorialRevision'), ('EditorialApproval'), ('EditorialPublication'), ('EditorialTargetLink'))
    SELECT COUNT(*)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN tables t ON t.table_name = c.relname
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname = 'public'
      AND c.relacl IS NOT NULL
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
  runCommand("docker", ["run", "-d", "--name", containerName, "-e", `POSTGRES_USER=${config.dbUser}`, "-e", `POSTGRES_PASSWORD=${config.dbPassword}`, "-e", `POSTGRES_DB=${config.dbName}`, "-p", `127.0.0.1:${port}:5432`, config.image], { label: "postgres_start" });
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
  runPsql(containerName, databaseName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
  runPsql(containerName, databaseName, "DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
}

function prepareEmptyDatabase(containerName: string, databaseName: string) {
  runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "dropdb", allowFailure: true });
  runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "createdb" });
}

function restoreDump(containerName: string, databaseName: string, dumpPath: string, dropPublicBeforeRestore = true) {
  if (dropPublicBeforeRestore) runPsql(containerName, databaseName, "DROP SCHEMA IF EXISTS public CASCADE");
  runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "-h", "127.0.0.1", "-U", config.dbUser, "-d", databaseName], { label: "pg_restore", input: readFileSync(dumpPath) });
}

function pgDump(containerName: string, databaseName: string) {
  return runCommandBuffer("docker", ["exec", "-i", containerName, "pg_dump", "--format=custom", "--no-owner", "--no-acl", "-h", "127.0.0.1", "-U", config.dbUser, databaseName], { label: "pg_dump" });
}

function runWorker(databaseUrl: string, mode: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", "scripts/test-editorial-revision-workflow-postgres.ts", "worker", mode], {
    label: `worker_${mode}`,
    allowFailure: true,
    env: {
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      APP_ENV: "local",
      NODE_ENV: "test",
      PRESENTATION_MODE: "false",
      EDITORIAL_REVISION_MUTATIONS_ENABLED: "true",
      EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED: undefined
    },
    secrets: [databaseUrl]
  });
}

function runNpx(args: string[], databaseUrl: string, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, { label, env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" }, secrets: [databaseUrl] });
}

function restoreSqliteClient() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], { label: "sqlite_prisma_generate", env: { DATABASE_URL: undefined, DIRECT_URL: undefined } });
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

function runCommand(command: string, args: string[], options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean; input?: Buffer; secrets?: readonly string[] } = { label: "command" }): CommandResult {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(command, args, { cwd: process.cwd(), env, input: options.input, encoding: options.input ? undefined : "utf8", shell: process.platform === "win32" && command.endsWith(".cmd") });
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
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key}_remote_database_rejected`);
  }
}

function sanitize(value: string, secrets: readonly string[] = []) {
  let clean = value.replaceAll(config.dbPassword, "[redacted-test-password]");
  for (const secret of secrets) clean = clean.split(secret).join("[redacted]");
  return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message) : "editorial_revision_workflow_postgres_failed");
  process.exitCode = 1;
});
