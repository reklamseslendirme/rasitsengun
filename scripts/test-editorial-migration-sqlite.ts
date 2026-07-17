import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const migrationName = "20260717010000_add_editorial_workflow_persistence_foundation";
const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
const realDatabasePath = path.join(process.cwd(), "prisma", "dev.db");
const realDatabaseHashBefore = fileHash(realDatabasePath);
const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-sqlite-"));
const tempDatabasePath = path.join(tempRoot, "editorial-acceptance.db");

let constraintTests = 0;

try {
  applyLegacyMigrations(tempDatabasePath);
  runDisposableSeed(tempDatabasePath);

  const before = openDatabase(tempDatabasePath);
  const legacyBefore = legacySnapshot(before);
  before.close();

  applyEditorialMigration(tempDatabasePath);

  const database = openDatabase(tempDatabasePath);
  try {
    const legacyAfter = legacySnapshot(database);
    assert.deepEqual(legacyAfter, legacyBefore, "The additive migration must not change legacy rows or fingerprints.");
    assertEditorialTablesEmpty(database);
    runConstraintAcceptance(database);
  } finally {
    database.close();
  }

  assert.equal(fileHash(realDatabasePath), realDatabaseHashBefore, "The real local SQLite database must remain unchanged.");
  console.log("Disposable SQLite editorial migration: PASS");
  console.log(`Constraint checks: ${constraintTests}`);
  console.log("Legacy snapshot: unchanged");
  console.log("Editorial tables after migration: empty");
  console.log("Real local database: unchanged");
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
  assert.equal(existsSync(tempRoot), false, "Temporary SQLite acceptance directory must be removed.");
}

function applyLegacyMigrations(databasePath: string) {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec("PRAGMA foreign_keys = OFF;");
    database.exec(`
      CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "checksum" TEXT NOT NULL,
        "finished_at" DATETIME,
        "migration_name" TEXT NOT NULL,
        "logs" TEXT,
        "rolled_back_at" DATETIME,
        "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "applied_steps_count" INTEGER NOT NULL DEFAULT 0
      );
    `);

    const legacyMigrations = readdirSync(migrationsRoot)
      .filter((name) => name !== migrationName)
      .filter((name) => statSync(path.join(migrationsRoot, name)).isDirectory())
      .sort();

    for (const name of legacyMigrations) {
      const sql = readFileSync(path.join(migrationsRoot, name, "migration.sql"), "utf8");
      database.exec("BEGIN;");
      try {
        database.exec(sql);
        database.prepare(`
          INSERT INTO "_prisma_migrations"
            ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
          VALUES (?, ?, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP, 1)
        `).run(randomUUID(), hashText(sql), name);
        database.exec("COMMIT;");
      } catch (error) {
        database.exec("ROLLBACK;");
        throw error;
      }
    }
  } finally {
    database.close();
  }
}

function applyEditorialMigration(databasePath: string) {
  const database = openDatabase(databasePath);
  const sql = readFileSync(path.join(migrationsRoot, migrationName, "migration.sql"), "utf8");
  try {
    database.exec("BEGIN;");
    database.exec(sql);
    database.prepare(`
      INSERT INTO "_prisma_migrations"
        ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
      VALUES (?, ?, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP, 1)
    `).run(randomUUID(), hashText(sql), migrationName);
    database.exec("COMMIT;");
  } catch (error) {
    database.exec("ROLLBACK;");
    throw error;
  } finally {
    database.close();
  }
}

function runDisposableSeed(databasePath: string) {
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  const databaseUrl = `file:${databasePath.replaceAll("\\", "/")}`;
  const result = spawnSync(command, ["tsx", "prisma/seed.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      SEED_PROFILE: "staging",
      SEED_DEMO_DATA: "false",
      APP_ENV: "staging",
      NODE_ENV: "test",
      ADMIN_EMAIL: "sqlite-editorial-admin@example.test",
      ADMIN_PASSWORD: "SQLiteEditorial!2026",
      PRESENTATION_MODE: "false",
      MAIL_PROVIDER: "MOCK",
      STORAGE_PROVIDER: "LOCAL",
      AI_PROVIDER: "mock"
    },
    encoding: "utf8",
    shell: process.platform === "win32"
  });
  assert.equal(result.status, 0, `Disposable SQLite seed failed.\n${sanitize(result.stdout)}\n${sanitize(result.stderr)}`);
}

function openDatabase(databasePath: string) {
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA foreign_keys = ON;");
  return database;
}

function legacySnapshot(database: DatabaseSync) {
  const tables = ["User", "City", "ServiceArea", "CityServiceLanding", "Article", "FAQ", "GlossaryTerm", "KnowledgeDocument", "AuditLog"];
  const counts = Object.fromEntries(tables.map((table) => [table, scalar(database, `SELECT COUNT(*) FROM "${table}"`)]));
  const criticalRows = database.prepare(`
    SELECT 'service' AS kind, id, slug, title AS value FROM "ServiceArea"
    UNION ALL
    SELECT 'article' AS kind, id, slug, title AS value FROM "Article"
    UNION ALL
    SELECT 'glossary' AS kind, id, slug, term AS value FROM "GlossaryTerm"
    ORDER BY kind, id
  `).all();
  return {
    counts,
    criticalFingerprint: hashText(JSON.stringify(criticalRows)),
    superAdmins: scalar(database, `SELECT COUNT(*) FROM "User" WHERE "role" = 'SUPER_ADMIN'`),
    sitemapCandidates: scalar(database, `
      SELECT
        (SELECT COUNT(*) FROM "Article" WHERE "isPublished" = 1) +
        (SELECT COUNT(*) FROM "ServiceArea" WHERE "isPublished" = 1) +
        (SELECT COUNT(*) FROM "GlossaryTerm" WHERE "isPublished" = 1) +
        (SELECT COUNT(*) FROM "CityServiceLanding"
          WHERE "isActive" = 1 AND "indexMode" = 'INDEX' AND "contentScore" >= 70 AND "uniquenessScore" >= 60)
    `)
  };
}

function assertEditorialTablesEmpty(database: DatabaseSync) {
  for (const table of ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"]) {
    assert.equal(scalar(database, `SELECT COUNT(*) FROM "${table}"`), 0, `${table} must be empty after migration.`);
  }
}

function runConstraintAcceptance(database: DatabaseSync) {
  const adminId = String(database.prepare(`SELECT id FROM "User" WHERE role = 'SUPER_ADMIN' ORDER BY "createdAt" LIMIT 1`).get()?.id);
  assert.notEqual(adminId, "undefined", "A disposable SUPER_ADMIN is required.");

  database.prepare(`
    INSERT INTO "User" ("id", "email", "name", "role", "isActive", "updatedAt")
    VALUES ('editorial_sqlite_lawyer', 'editorial-lawyer@example.test', 'Disposable Lawyer', 'LAWYER', 1, CURRENT_TIMESTAMP)
  `).run();
  database.prepare(`
    INSERT INTO "Article" ("id", "title", "slug", "excerpt", "content", "category", "isPublished", "createdAt", "updatedAt")
    VALUES
      ('editorial_sqlite_article_1', 'Editorial article 1', 'editorial-sqlite-article-1', 'Disposable', 'Disposable content.', 'Test', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('editorial_sqlite_article_2', 'Editorial article 2', 'editorial-sqlite-article-2', 'Disposable', 'Disposable content.', 'Test', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).run();
  database.prepare(`
    INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "currentRevisionNumber", "version", "createdByUserId")
    VALUES
      ('editorial_sqlite_item_1', 'ARTICLE', 'IN_REVIEW', 1, 1, ?),
      ('editorial_sqlite_item_2', 'ARTICLE', 'IN_REVIEW', 1, 1, ?),
      ('editorial_sqlite_item_3', 'SERVICE_AREA', 'IDEA', NULL, 1, ?)
  `).run(adminId, adminId, adminId);
  database.prepare(`
    INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "contentScore", "uniquenessScore", "createdByUserId")
    VALUES
      ('editorial_sqlite_revision_1', 'editorial_sqlite_item_1', 1, 'HUMAN', 'Revision 1', 'Disposable revision.', 'hash-1', 80, 70, 'editorial_sqlite_lawyer'),
      ('editorial_sqlite_revision_2', 'editorial_sqlite_item_2', 1, 'AI', 'Revision 2', 'Disposable revision.', 'hash-2', 75, 65, NULL)
  `).run();
  database.prepare(`
    INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId")
    VALUES ('editorial_sqlite_target_1', 'editorial_sqlite_item_1', 'ARTICLE', 'editorial_sqlite_article_1')
  `).run();
  database.prepare(`
    INSERT INTO "EditorialApproval" ("id", "editorialItemId", "editorialRevisionId", "decision", "reviewedByUserId")
    VALUES ('editorial_sqlite_approval_1', 'editorial_sqlite_item_1', 'editorial_sqlite_revision_1', 'APPROVED', 'editorial_sqlite_lawyer')
  `).run();
  database.prepare(`
    INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "publishedAt", "performedByUserId", "idempotencyKey")
    VALUES ('editorial_sqlite_publication_1', 'editorial_sqlite_item_1', 'editorial_sqlite_revision_1', 'PUBLISHED', CURRENT_TIMESTAMP, ?, 'editorial-sqlite-publish-1')
  `).run(adminId);
  pass();

  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('bad_duplicate_revision', 'editorial_sqlite_item_1', 1, 'AI', 'Bad', 'Bad', 'bad')`, "duplicate revision number");
  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('bad_orphan_revision', 'missing_item', 1, 'AI', 'Bad', 'Bad', 'bad')`, "orphan revision");
  reject(database, `INSERT INTO "EditorialApproval" ("id", "editorialItemId", "editorialRevisionId", "decision", "reviewedByUserId") VALUES ('bad_approval_user', 'editorial_sqlite_item_1', 'editorial_sqlite_revision_1', 'APPROVED', 'missing_user')`, "approval user FK");
  reject(database, `INSERT INTO "EditorialApproval" ("id", "editorialItemId", "editorialRevisionId", "decision", "reviewedByUserId") VALUES ('bad_approval_revision', 'editorial_sqlite_item_2', 'editorial_sqlite_revision_1', 'APPROVED', 'editorial_sqlite_lawyer')`, "approval revision ownership");
  reject(database, `INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "publishedAt", "performedByUserId") VALUES ('bad_publication_revision', 'editorial_sqlite_item_2', 'editorial_sqlite_revision_1', 'PUBLISHED', CURRENT_TIMESTAMP, '${adminId}')`, "publication revision ownership");
  reject(database, `INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId") VALUES ('bad_duplicate_target', 'editorial_sqlite_item_2', 'ARTICLE', 'editorial_sqlite_article_1')`, "duplicate target");
  reject(database, `INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId") VALUES ('bad_duplicate_item_target', 'editorial_sqlite_item_1', 'ARTICLE', 'editorial_sqlite_article_2')`, "duplicate item target");
  reject(database, `INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily") VALUES ('bad_zero_target', 'editorial_sqlite_item_2', 'ARTICLE')`, "zero target");
  reject(database, `INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId", "serviceAreaId") VALUES ('bad_two_targets', 'editorial_sqlite_item_2', 'ARTICLE', 'editorial_sqlite_article_2', (SELECT id FROM "ServiceArea" LIMIT 1))`, "two targets");
  reject(database, `INSERT INTO "EditorialTargetLink" ("id", "editorialItemId", "contentFamily", "articleId") VALUES ('bad_family_target', 'editorial_sqlite_item_3', 'SERVICE_AREA', 'editorial_sqlite_article_2')`, "family target mismatch");
  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "contentScore") VALUES ('bad_score_low', 'editorial_sqlite_item_2', 2, 'AI', 'Bad', 'Bad', 'bad', -1)`, "content score below zero");
  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "contentScore") VALUES ('bad_score_high', 'editorial_sqlite_item_2', 2, 'AI', 'Bad', 'Bad', 'bad', 101)`, "content score above one hundred");
  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "uniquenessScore") VALUES ('bad_unique_low', 'editorial_sqlite_item_2', 2, 'AI', 'Bad', 'Bad', 'bad', -1)`, "uniqueness below zero");
  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash", "uniquenessScore") VALUES ('bad_unique_high', 'editorial_sqlite_item_2', 2, 'AI', 'Bad', 'Bad', 'bad', 101)`, "uniqueness above one hundred");
  reject(database, `INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('bad_human_creator', 'editorial_sqlite_item_2', 2, 'HUMAN', 'Bad', 'Bad', 'bad')`, "human creator required");
  reject(database, `INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus") VALUES ('bad_workflow', 'ARTICLE', 'UNKNOWN')`, "invalid workflow enum");
  reject(database, `INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus") VALUES ('bad_family', 'UNKNOWN', 'IDEA')`, "invalid family enum");
  reject(database, `DELETE FROM "Article" WHERE "id" = 'editorial_sqlite_article_1'`, "target delete restriction");
  reject(database, `DELETE FROM "User" WHERE "id" = 'editorial_sqlite_lawyer'`, "actor history restriction");
  reject(database, `INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "publishedAt", "performedByUserId", "idempotencyKey") VALUES ('bad_duplicate_publication', 'editorial_sqlite_item_1', 'editorial_sqlite_revision_1', 'PUBLISHED', CURRENT_TIMESTAMP, '${adminId}', 'editorial-sqlite-publish-1')`, "publication idempotency");
  reject(database, `INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "currentRevisionNumber") VALUES ('bad_current_revision', 'ARTICLE', 'IDEA', 0)`, "current revision positive");
  reject(database, `INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus", "version") VALUES ('bad_version', 'ARTICLE', 'IDEA', 0)`, "optimistic version positive");
  reject(database, `INSERT INTO "EditorialPublication" ("id", "editorialItemId", "editorialRevisionId", "action", "performedByUserId") VALUES ('bad_publication_timestamp', 'editorial_sqlite_item_1', 'editorial_sqlite_revision_1', 'PUBLISHED', '${adminId}')`, "publication action timestamp");

  database.exec("BEGIN;");
  database.prepare(`INSERT INTO "EditorialItem" ("id", "contentFamily", "workflowStatus") VALUES ('editorial_sqlite_rollback_item', 'FAQ', 'IDEA')`).run();
  database.prepare(`INSERT INTO "EditorialRevision" ("id", "editorialItemId", "revisionNumber", "sourceType", "title", "content", "contentHash") VALUES ('editorial_sqlite_rollback_revision', 'editorial_sqlite_rollback_item', 1, 'AI', 'Rollback', 'Rollback', 'rollback')`).run();
  database.exec("ROLLBACK;");
  assert.equal(scalar(database, `SELECT COUNT(*) FROM "EditorialItem" WHERE id = 'editorial_sqlite_rollback_item'`), 0);
  assert.equal(scalar(database, `SELECT COUNT(*) FROM "EditorialRevision" WHERE id = 'editorial_sqlite_rollback_revision'`), 0);
  pass();
}

function reject(database: DatabaseSync, sql: string, label: string) {
  assert.throws(() => database.exec(sql), /constraint|foreign key|unique|check/i, `${label} should be rejected.`);
  pass();
}

function pass() {
  constraintTests += 1;
}

function scalar(database: DatabaseSync, sql: string) {
  const row = database.prepare(sql).get();
  const value = row ? Object.values(row)[0] : 0;
  return Number(value ?? 0);
}

function fileHash(filePath: string) {
  if (!existsSync(filePath)) return null;
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function hashText(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function sanitize(value: string) {
  return value.replaceAll("SQLiteEditorial!2026", "[redacted-test-password]").replaceAll(tempRoot, "[temporary-directory]");
}
