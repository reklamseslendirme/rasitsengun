import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { PrismaClient as PrismaClientType } from "@prisma/client";

type CommandResult = { stdout: string; stderr: string; status: number | null };
type LegacySnapshot = {
  users: number;
  superAdmins: number;
  cities: number;
  serviceAreas: number;
  landings: number;
  articles: number;
  faqs: number;
  glossary: number;
  knowledgeDocuments: number;
  auditLogs: number;
  sitemapCandidates: number;
  criticalFingerprint: string;
};

const migrationName = "20260717010000_add_editorial_workflow_persistence_foundation";
const dependentMigrationNames = new Set([
  migrationName,
  "20260718010000_harden_editorial_privileges"
]);
const config = {
  composeFile: "docker-compose.pgvector-test.yml",
  composeProject: "rasit-editorial-postgres-acceptance",
  containerName: "rasit-sengun-pgvector-test-db",
  volumeName: "rasit-sengun-pgvector-test-data",
  dbName: "rasit_pgvector_test",
  restoreDbName: "rasit_editorial_restore_test",
  dbUser: "pgvector_test_user",
  dbPassword: "pgvector_test_password_2026",
  startPort: 55520,
  endPort: 55550
} as const;

async function main() {
  if (process.argv[2] === "worker") {
    await runWorker(false);
  } else if (process.argv[2] === "restore-worker") {
    await runWorker(true);
  } else {
    await runParent();
  }
}

async function runParent() {
  assertSafeAmbientEnvironment();
  assert.ok(existsSync(config.composeFile), `${config.composeFile} is required.`);
  runCommand("docker", ["--version"], { label: "docker --version" });
  runCommand("docker", ["compose", "version"], { label: "docker compose version" });

  const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-postgres-"));
  const preDumpPath = path.join(tempRoot, "pre-editorial.sql");
  const postDumpPath = path.join(tempRoot, "post-editorial.sql");
  let port: number = config.startPort;
  let postgresClientGenerated = false;

  try {
    composeDown(port, true);
    port = await chooseFreePort(config.startPort, config.endPort);
    const databaseUrl = disposableDatabaseUrl(port, config.dbName);
    assertDisposableDatabaseUrl(databaseUrl, port, config.dbName);

    composeUp(port);
    await waitForContainerHealth();

    const legacySchemaPath = prepareLegacyMigrationWorkspace(tempRoot);
    runNpx(["prisma", "migrate", "deploy", "--schema", legacySchemaPath], databaseUrl, "legacy migration deploy");
    assert.equal(editorialTableCount(port, config.dbName), 0, "Editorial tables must not exist before the new migration.");

    runNpx(["prisma", "validate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres schema validate");
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres client generate");
    postgresClientGenerated = true;
    runStagingSeed(databaseUrl);

    const before = readLegacySnapshot(port, config.dbName);
    writeFileSync(preDumpPath, pgDump(port, config.dbName), "utf8");
    const preDumpChecksum = fileChecksum(preDumpPath);

    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "editorial migration deploy");
    const secondDeploy = runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "second migration deploy");
    assert.match(secondDeploy.stdout, /No pending migrations|already in sync/i, "Second migration deploy must be a no-op.");

    const after = readLegacySnapshot(port, config.dbName);
    assert.deepEqual(after, before, "Legacy PostgreSQL rows and fingerprints must not change.");
    assert.equal(editorialTableCount(port, config.dbName), 5, "All editorial tables must exist after migration.");
    assertEditorialTablesEmpty(port, config.dbName);
    runDriftCheck(databaseUrl);

    const worker = runNpx(["tsx", "scripts/test-editorial-migration-postgres.ts", "worker"], databaseUrl, "editorial postgres worker", false, {
      EDITORIAL_POSTGRES_PORT: String(port),
      APP_ENV: "local",
      NODE_ENV: "test",
      PRESENTATION_MODE: "false"
    });
    process.stdout.write(worker.stdout);

    writeFileSync(postDumpPath, pgDump(port, config.dbName), "utf8");
    const postDumpChecksum = fileChecksum(postDumpPath);
    restoreDump(port, postDumpPath);

    const restoreUrl = disposableDatabaseUrl(port, config.restoreDbName);
    const restoreWorker = runNpx(["tsx", "scripts/test-editorial-migration-postgres.ts", "restore-worker"], restoreUrl, "editorial restore worker", false, {
      EDITORIAL_POSTGRES_PORT: String(port),
      EDITORIAL_EXPECTED_SNAPSHOT: JSON.stringify(after),
      APP_ENV: "local",
      NODE_ENV: "test",
      PRESENTATION_MODE: "false"
    });
    process.stdout.write(restoreWorker.stdout);

    console.log("Disposable PostgreSQL editorial migration: PASS");
    console.log("Legacy snapshot: unchanged");
    console.log("Second deploy: no-op");
    console.log("Schema drift: zero");
    console.log(`Pre-migration dump checksum: ${preDumpChecksum}`);
    console.log(`Post-migration dump checksum: ${postDumpChecksum}`);
    console.log("Restore: constraints and Prisma query verified");
  } finally {
    runDockerExec(["dropdb", "--if-exists", "-U", config.dbUser, config.restoreDbName], port, "cleanup restore database", true);
    composeDown(port, true);
    rmSync(tempRoot, { recursive: true, force: true });
    assert.equal(existsSync(tempRoot), false, "Temporary PostgreSQL acceptance files must be removed.");
    if (postgresClientGenerated) restoreSqliteClient();
    verifyDockerCleanup();
  }
}

async function runWorker(restored: boolean) {
  const databaseUrl = process.env.DATABASE_URL;
  const port = Number(process.env.EDITORIAL_POSTGRES_PORT);
  assert.ok(databaseUrl, "Disposable DATABASE_URL is required.");
  assertDisposableDatabaseUrl(databaseUrl, port, restored ? config.restoreDbName : config.dbName);

  const {
    PrismaClient,
    Prisma,
    Role,
    EditorialContentFamily,
    EditorialWorkflowStatus,
    EditorialRevisionSourceType,
    EditorialApprovalDecision,
    EditorialPublicationAction
  } = await import("@prisma/client");
  const database = new PrismaClient();

  try {
    if (restored) {
      const expectedText = process.env.EDITORIAL_EXPECTED_SNAPSHOT;
      assert.ok(expectedText, "Restored snapshot expectation is required.");
      const expected: LegacySnapshot = JSON.parse(expectedText);
      const restoredSnapshot = await prismaLegacySnapshot(database, Prisma);
      assert.deepEqual(restoredSnapshot, expected, "Restored legacy snapshot must match the post-migration database.");
      assert.equal(await database.editorialItem.count(), 0, "Restored editorial item table must remain empty.");
      const constraints = await database.$queryRaw<Array<{ conname: string }>>(Prisma.sql`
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
      assert.equal(constraints.length, 5, "Restore must preserve the critical editorial constraints.");
      await assert.rejects(
        () => database.$executeRaw(Prisma.sql`
          INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "updatedAt")
          VALUES ('restored_bad_workflow', 'ARTICLE'::"EditorialContentFamily", 'UNKNOWN', CURRENT_TIMESTAMP)
        `),
        /invalid input value|enum/i
      );
      console.log("Restored PostgreSQL editorial constraints: PASS");
      return;
    }

    assert.equal(await database.editorialItem.count(), 0, "Editorial items must be empty before synthetic acceptance.");
    const admin = await database.user.findFirst({ where: { role: Role.SUPER_ADMIN }, select: { id: true } });
    assert.ok(admin, "Disposable staging seed must provide a SUPER_ADMIN.");

    await database.user.create({
      data: {
        id: "editorial_pg_lawyer",
        email: "editorial-lawyer@example.test",
        name: "Disposable Lawyer",
        role: Role.LAWYER
      }
    });
    await database.article.createMany({
      data: [
        { id: "editorial_pg_article_1", title: "Editorial article 1", slug: "editorial-pg-article-1", excerpt: "Disposable", content: "Disposable content.", category: "Test" },
        { id: "editorial_pg_article_2", title: "Editorial article 2", slug: "editorial-pg-article-2", excerpt: "Disposable", content: "Disposable content.", category: "Test" }
      ]
    });
    await database.editorialItem.createMany({
      data: [
        { id: "editorial_pg_item_1", contentFamily: EditorialContentFamily.ARTICLE, workflowStatus: EditorialWorkflowStatus.IN_REVIEW, currentRevisionNumber: 1, version: 1, createdByUserId: admin.id },
        { id: "editorial_pg_item_2", contentFamily: EditorialContentFamily.ARTICLE, workflowStatus: EditorialWorkflowStatus.IN_REVIEW, currentRevisionNumber: 1, version: 1, createdByUserId: admin.id },
        { id: "editorial_pg_item_3", contentFamily: EditorialContentFamily.SERVICE_AREA, workflowStatus: EditorialWorkflowStatus.IDEA, version: 1, createdByUserId: admin.id }
      ]
    });
    await database.editorialRevision.createMany({
      data: [
        { id: "editorial_pg_revision_1", editorialItemId: "editorial_pg_item_1", revisionNumber: 1, sourceType: EditorialRevisionSourceType.HUMAN, title: "Revision 1", content: "Disposable revision.", contentHash: "hash-1", contentScore: 80, uniquenessScore: 70, createdByUserId: "editorial_pg_lawyer" },
        { id: "editorial_pg_revision_2", editorialItemId: "editorial_pg_item_2", revisionNumber: 1, sourceType: EditorialRevisionSourceType.AI, title: "Revision 2", content: "Disposable revision.", contentHash: "hash-2", contentScore: 75, uniquenessScore: 65 }
      ]
    });
    await database.editorialTargetLink.create({
      data: { id: "editorial_pg_target_1", editorialItemId: "editorial_pg_item_1", contentFamily: EditorialContentFamily.ARTICLE, articleId: "editorial_pg_article_1" }
    });
    await database.editorialApproval.create({
      data: { id: "editorial_pg_approval_1", editorialItemId: "editorial_pg_item_1", editorialRevisionId: "editorial_pg_revision_1", decision: EditorialApprovalDecision.APPROVED, reviewedByUserId: "editorial_pg_lawyer" }
    });
    await database.editorialPublication.create({
      data: { id: "editorial_pg_publication_1", editorialItemId: "editorial_pg_item_1", editorialRevisionId: "editorial_pg_revision_1", action: EditorialPublicationAction.PUBLISHED, publishedAt: new Date(), performedByUserId: admin.id, idempotencyKey: "editorial-pg-publish-1" }
    });

    let checks = 1;
    const reject = async (operation: () => Promise<unknown>, message: string) => {
      await assert.rejects(operation, /constraint|foreign key|unique|duplicate|check|invalid input value|23503|23505|23514|enum/i, message);
      checks += 1;
    };

    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('bad_duplicate_revision', 'editorial_pg_item_1', 1, 'AI'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad')`), "Duplicate revision number must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('bad_orphan_revision', 'missing_item', 1, 'AI'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad')`), "Orphan revision must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialApproval" ("id", "editorialItemId", "editorialRevisionId", "decision", "reviewedByUserId") VALUES ('bad_approval_user', 'editorial_pg_item_1', 'editorial_pg_revision_1', 'APPROVED'::"EditorialApprovalDecision", 'missing_user')`), "Approval user FK must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialApproval" ("id", "editorialItemId", "editorialRevisionId", "decision", "reviewedByUserId") VALUES ('bad_approval_revision', 'editorial_pg_item_2', 'editorial_pg_revision_1', 'APPROVED'::"EditorialApprovalDecision", 'editorial_pg_lawyer')`), "Approval revision ownership must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "publishedAt", "performedByUserId") VALUES ('bad_publication_revision', 'editorial_pg_item_2', 'editorial_pg_revision_1', 'PUBLISHED'::"EditorialPublicationAction", CURRENT_TIMESTAMP, ${admin.id})`), "Publication revision ownership must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId") VALUES ('bad_duplicate_target', 'editorial_pg_item_2', 'ARTICLE'::"EditorialContentFamily", 'editorial_pg_article_1')`), "Duplicate target must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId") VALUES ('bad_duplicate_item_target', 'editorial_pg_item_1', 'ARTICLE'::"EditorialContentFamily", 'editorial_pg_article_2')`), "Duplicate item target must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily") VALUES ('bad_zero_target', 'editorial_pg_item_2', 'ARTICLE'::"EditorialContentFamily")`), "Zero target must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId", "serviceAreaId") VALUES ('bad_two_targets', 'editorial_pg_item_2', 'ARTICLE'::"EditorialContentFamily", 'editorial_pg_article_2', (SELECT id FROM "ServiceArea" LIMIT 1))`), "Two targets must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId") VALUES ('bad_family_target', 'editorial_pg_item_3', 'SERVICE_AREA'::"EditorialContentFamily", 'editorial_pg_article_2')`), "Family target mismatch must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "contentScore") VALUES ('bad_score_low', 'editorial_pg_item_2', 2, 'AI'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad', -1)`), "Low content score must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "contentScore") VALUES ('bad_score_high', 'editorial_pg_item_2', 2, 'AI'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad', 101)`), "High content score must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "uniquenessScore") VALUES ('bad_unique_low', 'editorial_pg_item_2', 2, 'AI'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad', -1)`), "Low uniqueness score must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "uniquenessScore") VALUES ('bad_unique_high', 'editorial_pg_item_2', 2, 'AI'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad', 101)`), "High uniqueness score must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('bad_human_creator', 'editorial_pg_item_2', 2, 'HUMAN'::"EditorialRevisionSourceType", 'Bad', 'Bad', 'bad')`), "Human creator must be required.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "updatedAt") VALUES ('bad_workflow', 'ARTICLE'::"EditorialContentFamily", 'UNKNOWN', CURRENT_TIMESTAMP)`), "Invalid workflow enum must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "updatedAt") VALUES ('bad_family', 'UNKNOWN', 'IDEA'::"EditorialWorkflowStatus", CURRENT_TIMESTAMP)`), "Invalid family enum must fail.");
    await reject(() => database.article.delete({ where: { id: "editorial_pg_article_1" } }), "Target deletion must be restricted.");
    await reject(() => database.user.delete({ where: { id: "editorial_pg_lawyer" } }), "Actor deletion must be restricted.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "publishedAt", "performedByUserId", "idempotencyKey") VALUES ('bad_duplicate_publication', 'editorial_pg_item_1', 'editorial_pg_revision_1', 'PUBLISHED'::"EditorialPublicationAction", CURRENT_TIMESTAMP, ${admin.id}, 'editorial-pg-publish-1')`), "Publication idempotency must fail.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "currentRevisionNumber", "updatedAt") VALUES ('bad_current_revision', 'ARTICLE'::"EditorialContentFamily", 'IDEA'::"EditorialWorkflowStatus", 0, CURRENT_TIMESTAMP)`), "Current revision must be positive.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "version", "updatedAt") VALUES ('bad_version', 'ARTICLE'::"EditorialContentFamily", 'IDEA'::"EditorialWorkflowStatus", 0, CURRENT_TIMESTAMP)`), "Optimistic version must be positive.");
    await reject(() => database.$executeRaw(Prisma.sql`INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "performedByUserId") VALUES ('bad_publication_timestamp', 'editorial_pg_item_1', 'editorial_pg_revision_1', 'PUBLISHED'::"EditorialPublicationAction", ${admin.id})`), "Publication action timestamp must be required.");

    await assert.rejects(
      () => database.$transaction(async (transaction) => {
        await transaction.editorialItem.create({ data: { id: "editorial_pg_rollback_item", contentFamily: EditorialContentFamily.FAQ } });
        await transaction.editorialRevision.create({ data: { id: "editorial_pg_rollback_revision", editorialItemId: "editorial_pg_rollback_item", revisionNumber: 1, sourceType: EditorialRevisionSourceType.AI, title: "Rollback", content: "Rollback", contentHash: "rollback" } });
        throw new Error("intentional_editorial_rollback");
      }),
      /intentional_editorial_rollback/
    );
    assert.equal(await database.editorialItem.count({ where: { id: "editorial_pg_rollback_item" } }), 0);
    assert.equal(await database.editorialRevision.count({ where: { id: "editorial_pg_rollback_revision" } }), 0);
    checks += 1;
    assert.equal(checks, 25, "All PostgreSQL editorial constraint checks must run.");

    await database.editorialPublication.deleteMany({ where: { id: { startsWith: "editorial_pg_" } } });
    await database.editorialApproval.deleteMany({ where: { id: { startsWith: "editorial_pg_" } } });
    await database.editorialTargetLink.deleteMany({ where: { id: { startsWith: "editorial_pg_" } } });
    await database.editorialRevision.deleteMany({ where: { id: { startsWith: "editorial_pg_" } } });
    await database.editorialItem.deleteMany({ where: { id: { startsWith: "editorial_pg_" } } });
    await database.article.deleteMany({ where: { id: { startsWith: "editorial_pg_" } } });
    await database.user.delete({ where: { id: "editorial_pg_lawyer" } });
    assert.equal(await database.editorialItem.count(), 0, "Synthetic editorial rows must be cleaned up.");

    console.log("PostgreSQL editorial constraints: PASS");
    console.log(`Constraint checks: ${checks}`);
    console.log("Transaction rollback: PASS");
    console.log("Synthetic rows cleanup: PASS");
  } finally {
    await database.$disconnect();
  }
}

function prepareLegacyMigrationWorkspace(tempRoot: string) {
  const prismaRoot = path.join(tempRoot, "prisma");
  const migrationsTarget = path.join(prismaRoot, "migrations");
  mkdirSync(migrationsTarget, { recursive: true });
  cpSync("prisma/postgresql/schema.prisma", path.join(prismaRoot, "schema.prisma"));
  const sourceRoot = "prisma/postgresql/migrations";
  for (const name of readdirSync(sourceRoot)) {
    if (dependentMigrationNames.has(name)) continue;
    const source = path.join(sourceRoot, name);
    const target = path.join(migrationsTarget, name);
    if (statSync(source).isDirectory()) cpSync(source, target, { recursive: true });
    else cpSync(source, target);
  }
  return path.join(prismaRoot, "schema.prisma");
}

function readLegacySnapshot(port: number, databaseName: string): LegacySnapshot {
  const sql = `
    SELECT json_build_object(
      'users', (SELECT COUNT(*) FROM "User"),
      'superAdmins', (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role"),
      'cities', (SELECT COUNT(*) FROM "City"),
      'serviceAreas', (SELECT COUNT(*) FROM "ServiceArea"),
      'landings', (SELECT COUNT(*) FROM "CityServiceLanding"),
      'articles', (SELECT COUNT(*) FROM "Article"),
      'faqs', (SELECT COUNT(*) FROM "FAQ"),
      'glossary', (SELECT COUNT(*) FROM "GlossaryTerm"),
      'knowledgeDocuments', (SELECT COUNT(*) FROM "KnowledgeDocument"),
      'auditLogs', (SELECT COUNT(*) FROM "AuditLog"),
      'sitemapCandidates',
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60),
      'criticalFingerprint', (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || slug || ':' || value, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, slug, title AS value FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug, title FROM "Article"
          UNION ALL SELECT 'glossary', id, slug, term FROM "GlossaryTerm"
        ) critical
      )
    )::text;
  `;
  const result = runDockerExec(["psql", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", databaseName, "-c", sql], port, "legacy snapshot");
  return JSON.parse(result.stdout.trim());
}

async function prismaLegacySnapshot(database: PrismaClientType, Prisma: typeof import("@prisma/client").Prisma) {
  const rows = await database.$queryRaw<Array<{ snapshot: LegacySnapshot }>>(Prisma.sql`
    SELECT json_build_object(
      'users', (SELECT COUNT(*) FROM "User"),
      'superAdmins', (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN'::"Role"),
      'cities', (SELECT COUNT(*) FROM "City"),
      'serviceAreas', (SELECT COUNT(*) FROM "ServiceArea"),
      'landings', (SELECT COUNT(*) FROM "CityServiceLanding"),
      'articles', (SELECT COUNT(*) FROM "Article"),
      'faqs', (SELECT COUNT(*) FROM "FAQ"),
      'glossary', (SELECT COUNT(*) FROM "GlossaryTerm"),
      'knowledgeDocuments', (SELECT COUNT(*) FROM "KnowledgeDocument"),
      'auditLogs', (SELECT COUNT(*) FROM "AuditLog"),
      'sitemapCandidates',
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished") +
        (SELECT COUNT(*) FROM "CityServiceLanding" WHERE "isActive" AND "indexMode" = 'INDEX'::"IndexMode" AND "contentScore" >= 70 AND "uniquenessScore" >= 60),
      'criticalFingerprint', (
        SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || slug || ':' || value, '|' ORDER BY kind, id), ''))
        FROM (
          SELECT 'service' AS kind, id, slug, title AS value FROM "ServiceArea"
          UNION ALL SELECT 'article', id, slug, title FROM "Article"
          UNION ALL SELECT 'glossary', id, slug, term FROM "GlossaryTerm"
        ) critical
      )
    ) AS snapshot
  `);
  return rows[0].snapshot;
}

function editorialTableCount(port: number, databaseName: string) {
  const result = runDockerExec([
    "psql", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", databaseName, "-c",
    `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('EditorialItem', 'EditorialRevision', 'EditorialApproval', 'EditorialPublication', 'EditorialTargetLink');`
  ], port, "editorial table count");
  return Number(result.stdout.trim());
}

function assertEditorialTablesEmpty(port: number, databaseName: string) {
  const result = runDockerExec([
    "psql", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", databaseName, "-c",
    `SELECT (SELECT COUNT(*) FROM "EditorialItem") + (SELECT COUNT(*) FROM "EditorialRevision") + (SELECT COUNT(*) FROM "EditorialApproval") + (SELECT COUNT(*) FROM "EditorialPublication") + (SELECT COUNT(*) FROM "EditorialTargetLink");`
  ], port, "editorial empty tables");
  assert.equal(Number(result.stdout.trim()), 0, "Editorial tables must be empty immediately after migration.");
}

function runStagingSeed(databaseUrl: string) {
  runNpx(["tsx", "prisma/seed.ts"], databaseUrl, "disposable staging seed", false, {
    SEED_PROFILE: "staging",
    SEED_DEMO_DATA: "false",
    APP_ENV: "staging",
    NODE_ENV: "test",
    ADMIN_EMAIL: "editorial-postgres-admin@example.test",
    ADMIN_PASSWORD: "EditorialPostgres!2026",
    PRESENTATION_MODE: "false",
    MAIL_PROVIDER: "MOCK",
    STORAGE_PROVIDER: "LOCAL",
    AI_PROVIDER: "mock"
  });
}

function runDriftCheck(databaseUrl: string) {
  const result = runNpx([
    "prisma", "migrate", "diff", "--from-url", databaseUrl,
    "--to-schema-datamodel", "prisma/postgresql/schema.prisma", "--exit-code"
  ], databaseUrl, "editorial schema drift", true);
  assert.equal(result.status, 0, `Editorial schema drift detected.\n${result.stdout}\n${result.stderr}`);
}

function pgDump(port: number, databaseName: string) {
  return runDockerExec(["pg_dump", "--no-owner", "--no-privileges", "-U", config.dbUser, databaseName], port, "pg_dump").stdout;
}

function restoreDump(port: number, dumpPath: string) {
  runDockerExec(["dropdb", "--if-exists", "-U", config.dbUser, config.restoreDbName], port, "drop restore database", true);
  runDockerExec(["createdb", "-U", config.dbUser, config.restoreDbName], port, "create restore database");
  runDockerExec(["psql", "-v", "ON_ERROR_STOP=1", "-U", config.dbUser, "-d", config.restoreDbName], port, "restore post-migration dump", false, readFileSync(dumpPath, "utf8"));
}

function fileChecksum(filePath: string) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free disposable PostgreSQL port found in ${start}-${end}.`);
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function disposableDatabaseUrl(port: number, databaseName: string) {
  return `postgresql://${config.dbUser}:${config.dbPassword}@127.0.0.1:${port}/${databaseName}?schema=public`;
}

function assertDisposableDatabaseUrl(value: string, port: number, databaseName: string) {
  const parsed = new URL(value);
  assert.match(parsed.protocol, /^postgres(?:ql)?:$/);
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.port, String(port));
  assert.equal(parsed.username, config.dbUser);
  assert.equal(parsed.password, config.dbPassword);
  assert.equal(parsed.pathname, `/${databaseName}`);
}

function assertSafeAmbientEnvironment() {
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key} points to a non-local PostgreSQL host.`);
  }
}

function composeUp(port: number) {
  runDockerCompose(["up", "-d"], port, "docker compose up");
}

function composeDown(port: number, allowFailure: boolean) {
  const result = runDockerCompose(["down", "--volumes", "--remove-orphans"], port, "docker compose down", true);
  if (!allowFailure && result.status !== 0) throw new Error(`docker compose down failed.\n${result.stderr}`);
}

function runDockerCompose(args: string[], port: number, label: string, allowFailure = false) {
  return runCommand("docker", ["compose", "-f", config.composeFile, "-p", config.composeProject, ...args], {
    label,
    allowFailure,
    env: { PGVECTOR_TEST_PORT: String(port) }
  });
}

function runDockerExec(args: string[], port: number, label: string, allowFailure = false, input?: string) {
  return runCommand("docker", ["exec", "-i", config.containerName, ...args], {
    label,
    allowFailure,
    input,
    env: { PGVECTOR_TEST_PORT: String(port) }
  });
}

async function waitForContainerHealth() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 90_000) {
    const result = runCommand("docker", ["inspect", "-f", "{{.State.Health.Status}}", config.containerName], { label: "docker health", allowFailure: true });
    if (result.stdout.trim() === "healthy") return;
    await delay(1_500);
  }
  throw new Error("Disposable PostgreSQL container did not become healthy.");
}

function runNpx(args: string[], databaseUrl: string, label: string, allowFailure = false, extraEnv: Record<string, string | undefined> = {}) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    allowFailure,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, ...extraEnv }
  });
}

function restoreSqliteClient() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "restore SQLite Prisma client",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined }
  });
}

function verifyDockerCleanup() {
  const containers = runCommand("docker", ["ps", "-a", "--filter", `name=${config.containerName}`, "--format", "{{.Names}}"], { label: "verify container cleanup" }).stdout;
  const volumes = runCommand("docker", ["volume", "ls", "--filter", `name=${config.volumeName}`, "--format", "{{.Name}}"], { label: "verify volume cleanup" }).stdout;
  assert.equal(containers.includes(config.containerName), false, "Disposable PostgreSQL container must be removed.");
  assert.equal(volumes.includes(config.volumeName), false, "Disposable PostgreSQL volume must be removed.");
}

function runCommand(
  command: string,
  args: string[],
  options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean; input?: string }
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
    encoding: "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitize(result.stdout ?? "");
  const stderr = sanitize(result.stderr ?? "");
  if (result.error && !options.allowFailure) throw new Error(`${options.label} failed: ${result.error.message}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) {
    throw new Error(`${options.label} exited with ${result.status}\n${stdout}\n${stderr}`.trim());
  }
  return { stdout, stderr, status: result.status };
}

function sanitize(value: string) {
  return value
    .replaceAll(config.dbPassword, "[redacted-test-password]")
    .replaceAll("EditorialPostgres!2026", "[redacted-seed-password]")
    .replace(/postgresql:\/\/[^@\s]+@127\.0\.0\.1:\d+\/[^\s]+/g, "postgresql://[redacted]@127.0.0.1:[port]/[database]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message) : "Unknown editorial PostgreSQL acceptance error.");
  process.exitCode = 1;
});
