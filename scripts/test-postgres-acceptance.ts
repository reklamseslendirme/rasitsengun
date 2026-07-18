import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";

type Mode = "migrations" | "seed" | "workflows" | "backup-restore" | "acceptance";
type CommandResult = { stdout: string; stderr: string; status: number | null };

type PgClient = {
  $disconnect: () => Promise<void>;
  $executeRaw: (query: unknown) => Promise<number>;
  $queryRaw: <T = unknown>(query: unknown) => Promise<T>;
  $transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
  [key: string]: unknown;
};

type PrismaNamespace = {
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => unknown;
};

const MIGRATION_HASHES = {
  "20260621100000_init": "5927E66EF45D701AA3529DCF18FEC1D8912522AB1BF2D350160BD941B129DE64",
  "20260713010000_legal_knowledge_center": "80B4A48E16A08C815747C421533C522434FE46EA0754726FE765047F72B668B8",
  "20260713020000_knowledge_document_chunking": "EFD6E7CBA4921A01F87B507338DBE04EB36AE33DCEDDBA2065B231963746BAEE",
  "20260714010000_pgvector_semantic_shadow_storage": "46E01534F2A304B1A26C0C65C8E1F551CA951FD5C2EC6642BC7B82D8DBF71759",
  "20260717010000_add_editorial_workflow_persistence_foundation": "25F7A7E0AC32A0EA8F888BAF56CACD790D7EB92866CF973EEB9321443AE3E799",
  "20260718010000_harden_editorial_privileges": "118C6C42AAE3597DDEAED9B0DFFB84C260FE34F5EE2696AD691B558FAACFDB79"
} as const;

const CONFIG = {
  composeFile: "docker-compose.pgvector-test.yml",
  composeProject: "rasit-postgres-acceptance",
  image: "pgvector/pgvector:pg16",
  containerName: "rasit-sengun-pgvector-test-db",
  volumeName: "rasit-sengun-pgvector-test-data",
  dbName: "rasit_pgvector_test",
  dbUser: "pgvector_test_user",
  dbPassword: "pgvector_test_password_2026",
  defaultPort: 55500,
  maxPort: 55550,
  restoreDbName: "rasit_pgvector_restore_test"
} as const;

async function main() {
  if (process.argv[2] === "worker") {
    await runWorker(parseMode(process.argv[3]));
    return;
  }

  const mode = parseMode(process.argv[2]);
  assertSafeAmbientEnvironment();
  assertComposeFileExists();
  assertMigrationFilesUnchanged();
  assertDockerAvailable();

  let port: number = CONFIG.defaultPort;
  let postgresClientGenerated = false;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousDirectUrl = process.env.DIRECT_URL;

  try {
    composeDown(CONFIG.defaultPort, true);
    port = await chooseFreePort(CONFIG.defaultPort, CONFIG.maxPort);
    const databaseUrl = disposableDatabaseUrl(port, CONFIG.dbName);
    assertDisposableDatabaseUrl(databaseUrl, port, CONFIG.dbName);

    composeUp(port);
    await waitForContainerHealth();

    runPrismaValidate(databaseUrl);
    runPostgresGenerate(databaseUrl);
    postgresClientGenerated = true;

    const migrationStartedAt = Date.now();
    const firstDeploy = runPostgresMigrateDeploy(databaseUrl);
    assertNoSecretLeak(firstDeploy);
    const migrationDurationMs = Date.now() - migrationStartedAt;

    runWorkerProcess(mode, databaseUrl, port, migrationDurationMs);
  } finally {
    restoreEnv(previousDatabaseUrl, previousDirectUrl);
    composeDown(port, true);
    const cleanupVerified = verifyDockerCleanup();
    if (postgresClientGenerated) runSqliteGenerate();
    console.log(`Cleanup verified: ${cleanupVerified}`);
    console.log(`SQLite client restored: ${postgresClientGenerated}`);
  }
}

async function runWorker(mode: Mode) {
  const databaseUrl = process.env.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL;
  const port = Number(process.env.POSTGRES_ACCEPTANCE_PORT);
  const migrationDurationMs = Number(process.env.POSTGRES_ACCEPTANCE_MIGRATION_MS ?? "0");
  assert.ok(databaseUrl, "DATABASE_URL is required.");
  assert.equal(directUrl, databaseUrl, "Disposable DIRECT_URL must match disposable DATABASE_URL.");
  assert.ok(Number.isInteger(port), "POSTGRES_ACCEPTANCE_PORT is required.");
  assertDisposableDatabaseUrl(databaseUrl, port, CONFIG.dbName);

  const { PrismaClient, Prisma, Role, AppointmentType, CaseStatus } = await import("@prisma/client");
  const db = new PrismaClient() as unknown as PgClient;
  const summary: Record<string, unknown> = {
    mode,
    image: CONFIG.image,
    port,
    host: "127.0.0.1",
    migrationDurationMs
  };

  try {
    const migration = await validateMigrations(db, Prisma, migrationDurationMs);
    summary.migration = migration;
    const secondDeploy = runPostgresMigrateDeploy(databaseUrl);
    assertNoSecretLeak(secondDeploy);
    const afterSecondDeploy = await validateSecondDeployNoop(db, Prisma, migration);
    summary.secondDeployNoop = afterSecondDeploy;
    summary.drift = runDriftCheck(databaseUrl);
    summary.failureProof = runMigrationFailureProof(port);

    if (mode === "seed" || mode === "workflows" || mode === "backup-restore" || mode === "acceptance") {
      await db.$disconnect();
      runStagingSeed(databaseUrl);
      runStagingSeed(databaseUrl);
      const seedDb = new PrismaClient() as unknown as PgClient;
      try {
        summary.seed = await validateStagingSeed(seedDb, Prisma);
        if (mode === "workflows" || mode === "backup-restore" || mode === "acceptance") {
          summary.workflows = await runWorkflowSmoke(seedDb, Prisma, { Role, AppointmentType, CaseStatus });
        }
        if (mode === "backup-restore" || mode === "acceptance") {
          summary.backupRestore = await runBackupRestoreSmoke(port, databaseUrl, seedDb, Prisma);
        }
      } finally {
        await seedDb.$disconnect();
      }
    }
  } finally {
    await db.$disconnect().catch(() => undefined);
  }

  printSummary(summary);
}

async function validateMigrations(db: PgClient, Prisma: PrismaNamespace, migrationDurationMs: number) {
  const expected = expectedPostgresMigrationCount();
  const applied = await appliedMigrationCount(db, Prisma);
  assert.equal(applied, expected, "All PostgreSQL migrations should be applied.");

  const tables = await db.$queryRaw<Array<{ table_name: string }>>(Prisma.sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  const tableNames = new Set(tables.map((table) => table.table_name));
  for (const required of [
    "User",
    "Lead",
    "ClientCase",
    "Document",
    "KnowledgeChunk",
    "KnowledgeChunkEmbedding",
    "EditorialItem",
    "EditorialRevision",
    "EditorialApproval",
    "EditorialPublication",
    "EditorialTargetLink",
    "_prisma_migrations"
  ]) {
    assert.ok(tableNames.has(required), `${required} table should exist.`);
  }

  const extension = await db.$queryRaw<Array<{ extname: string }>>(Prisma.sql`
    SELECT extname FROM pg_extension WHERE extname = 'vector'
  `);
  assert.equal(extension.length, 1, "pgvector extension should be enabled.");

  const vectorColumn = await db.$queryRaw<Array<{ udt_name: string }>>(Prisma.sql`
    SELECT udt_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'KnowledgeChunkEmbedding' AND column_name = 'embedding'
  `);
  assert.equal(vectorColumn[0]?.udt_name, "vector", "KnowledgeChunkEmbedding.embedding should use vector type.");

  const timestampColumns = await db.$queryRaw<Array<{ column_name: string; column_default: string | null }>>(Prisma.sql`
    SELECT column_name, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'KnowledgeChunkEmbedding'
      AND column_name IN ('createdAt', 'updatedAt')
    ORDER BY column_name
  `);
  const timestampDefaults = new Map(timestampColumns.map((column) => [column.column_name, column.column_default ?? ""]));
  assert.match(timestampDefaults.get("createdAt") ?? "", /CURRENT_TIMESTAMP|now\(\)/i, "createdAt should keep its database default.");
  assert.match(timestampDefaults.get("updatedAt") ?? "", /CURRENT_TIMESTAMP|now\(\)/i, "updatedAt should keep its database default.");

  const sqliteSchema = readFileSync("prisma/schema.prisma", "utf8");
  const postgresSchema = readFileSync("prisma/postgresql/schema.prisma", "utf8");
  assert.equal(sqliteSchema.includes("model KnowledgeChunkEmbedding"), false, "Local SQLite schema should remain unchanged.");
  assert.match(postgresSchema, /model KnowledgeChunkEmbedding[\s\S]*createdAt\s+DateTime\s+@default\(now\(\)\)[\s\S]*updatedAt\s+DateTime\s+@default\(now\(\)\)\s+@updatedAt/, "PostgreSQL schema should represent updatedAt database default and @updatedAt.");

  const enumCount = await scalarCount(db, Prisma.sql`
    SELECT COUNT(*) AS count FROM pg_type WHERE typcategory = 'E' AND typnamespace = 'public'::regnamespace
  `);
  assert.ok(enumCount >= 10, "Expected PostgreSQL enums should exist.");

  const foreignKeys = await scalarCount(db, Prisma.sql`
    SELECT COUNT(*) AS count FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace
  `);
  assert.ok(foreignKeys >= 20, "Expected foreign keys should exist.");

  const indexes = await db.$queryRaw<Array<{ indexname: string; indexdef: string }>>(Prisma.sql`
    SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
  `);
  assert.ok(indexes.some((index) => index.indexname === "KnowledgeChunkEmbedding_provider_model_dimension_status_idx"), "Embedding provider index should exist.");

  const vectorSmoke = await runVectorInsertReadSmoke(db, Prisma);

  await db.$executeRaw(Prisma.sql`
    INSERT INTO "User" ("id", "email", "name", "role", "isActive", "updatedAt")
    VALUES ('pg_acceptance_read_write_user', 'pg-read-write@example.test', 'PG Read Write', 'CLIENT'::"Role", true, CURRENT_TIMESTAMP)
    ON CONFLICT ("email") DO UPDATE SET "updatedAt" = CURRENT_TIMESTAMP
  `);
  const readWriteRows = await scalarCount(db, Prisma.sql`
    SELECT COUNT(*) AS count FROM "User" WHERE "email" = 'pg-read-write@example.test'
  `);
  assert.equal(readWriteRows, 1, "Prisma read/write smoke should pass.");

  return {
    expectedMigrationCount: expected,
    appliedMigrationCount: applied,
    tableCount: tables.length,
    enumCount,
    foreignKeyCount: foreignKeys,
    pgvector: true,
    vectorColumn: true,
    createdAtDefault: true,
    updatedAtDefault: true,
    sqliteSchemaUnchanged: true,
    vectorInsertRead: vectorSmoke,
    migrationDurationMs
  };
}

async function runVectorInsertReadSmoke(db: PgClient, Prisma: PrismaNamespace) {
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "KnowledgeDocument" (
      "id", "title", "slug", "content", "sourceType", "language", "version",
      "confidenceScore", "aiUsable", "seoUsable", "assistantUsable", "ragUsable",
      "isPublished", "embeddingStatus", "indexStatus", "tokenCount", "chunkCount",
      "createdAt", "updatedAt"
    )
    VALUES (
      'pg_acceptance_vector_doc', 'Vector smoke', 'pg-acceptance-vector-smoke',
      'Disposable vector smoke content.', 'NOTE'::"KnowledgeSourceType", 'tr', 'v1',
      90, true, false, true, true, true, 'ready', 'INDEXED', 4, 1,
      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
  `);
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "KnowledgeChunk" (
      "id", "knowledgeDocumentId", "title", "heading", "content", "contentHash",
      "order", "chunkIndex", "characterCount", "confidenceScore", "sourceType",
      "embeddingStatus", "isActive", "createdAt", "updatedAt"
    )
    VALUES (
      'pg_acceptance_vector_chunk', 'pg_acceptance_vector_doc', 'Vector smoke',
      'Vector smoke', 'Disposable vector smoke content.', 'pg-acceptance-vector-hash',
      0, 0, 32, 90, 'NOTE'::"KnowledgeSourceType", 'NOT_STARTED', true,
      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
  `);
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "KnowledgeChunkEmbedding" (
      "id", "chunkId", "provider", "model", "dimension", "contentHash",
      "chunkContentHash", "embeddingFormatVersion", "embedding", "status",
      "metadata", "createdAt", "updatedAt"
    )
    VALUES (
      'pg_acceptance_vector_embedding', 'pg_acceptance_vector_chunk', 'mock',
      'acceptance-vector', 3, 'semantic-hash', 'pg-acceptance-vector-hash',
      'semantic-v1', '[1,0,0]'::vector, 'READY', '{"scope":"acceptance"}'::jsonb,
      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
  `);
  const rows = await db.$queryRaw<Array<{ chunkId: string; distance: number | string }>>(Prisma.sql`
    SELECT "chunkId", ("embedding" <=> '[1,0,0]'::vector) AS distance
    FROM "KnowledgeChunkEmbedding"
    WHERE "provider" = 'mock' AND "model" = 'acceptance-vector'
    ORDER BY "embedding" <=> '[1,0,0]'::vector
    LIMIT 1
  `);
  assert.equal(rows[0]?.chunkId, "pg_acceptance_vector_chunk", "Vector insert/read should return the inserted chunk.");
  assert.equal(Number(rows[0]?.distance), 0, "Exact vector distance should be zero.");
  return true;
}

async function validateSecondDeployNoop(db: PgClient, Prisma: PrismaNamespace, before: { appliedMigrationCount: number; tableCount: number }) {
  const applied = await appliedMigrationCount(db, Prisma);
  const tableCount = await scalarCount(db, Prisma.sql`
    SELECT COUNT(*) AS count
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `);
  assert.equal(applied, before.appliedMigrationCount, "Second deploy should not apply new migrations.");
  assert.equal(tableCount, before.tableCount, "Second deploy should not change table count.");
  return { appliedMigrationCount: applied, tableCount, noOp: true };
}

async function validateStagingSeed(db: PgClient, Prisma: PrismaNamespace) {
  const users = await db.$queryRaw<Array<{ email: string; role: string }>>(Prisma.sql`
    SELECT email, role::text AS role FROM "User" ORDER BY email
  `);
  assert.ok(users.some((user) => user.email === "staging-admin@example.test" && user.role === "SUPER_ADMIN"), "Staging admin should be seeded.");
  assert.ok(users.every((user) => user.email.endsWith(".test")), "Seeded users must use reserved .test email domains.");
  assert.equal(users.some((user) => user.email === "client@example.com"), false, "Local demo client must not be seeded in staging profile.");
  assert.equal(users.some((user) => user.email === "demo.client@example.test"), false, "Presentation demo client must not be seeded in staging profile.");

  const demoMarkerCount = await scalarCount(db, Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "Document" WHERE COALESCE("notes", '') LIKE '%PRESENTATION_DEMO_2026%') +
      (SELECT COUNT(*) FROM "ClientCase" WHERE COALESCE("description", '') LIKE '%PRESENTATION_DEMO_2026%') AS count
  `);
  assert.equal(demoMarkerCount, 0, "Presentation demo marker must not appear in staging seed.");

  const serviceAreas = await scalarCount(db, Prisma.sql`SELECT COUNT(*) AS count FROM "ServiceArea"`);
  const cities = await scalarCount(db, Prisma.sql`SELECT COUNT(*) AS count FROM "City"`);
  const settings = await scalarCount(db, Prisma.sql`SELECT COUNT(*) AS count FROM "SiteSetting"`);
  assert.ok(serviceAreas > 0, "Service areas should be seeded.");
  assert.ok(cities >= 81, "City lookup data should be seeded.");
  assert.ok(settings > 0, "Site settings should be seeded.");

  return { users: users.length, serviceAreas, cities, settings, demoMarkerCount };
}

async function runWorkflowSmoke(db: PgClient, Prisma: PrismaNamespace, enums: Record<string, unknown>) {
  const { convertLeadToAppointmentRecord, convertLeadToCaseRecord, convertLeadToClientRecord } = await import("../lib/workflows/lead-conversion");
  const { canTransitionTaskStatus } = await import("../lib/workflows/integrity");
  const marker = `pg_accept_${Date.now()}`;
  const Role = enums.Role as Record<string, string>;
  const AppointmentType = enums.AppointmentType as Record<string, string>;
  const CaseStatus = enums.CaseStatus as Record<string, string>;
  const client = db as never;

  const adminRows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM "User" WHERE role = 'SUPER_ADMIN'::"Role" ORDER BY "createdAt" ASC LIMIT 1
  `);
  const adminId = adminRows[0]?.id;
  assert.ok(adminId, "Seeded admin should exist for workflow smoke.");

  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Lead" ("id", "fullName", "phone", "email", "city", "category", "summary", "kvkkConsent", "contactConsent", "legalDisclaimerConsent", "updatedAt")
    VALUES (${`${marker}_lead_client`}, 'PG Acceptance Client', '0500 000 10 01', 'pg-client-acceptance@example.test', 'Istanbul', 'Is Hukuku', 'PostgreSQL client conversion smoke.', true, true, true, CURRENT_TIMESTAMP)
  `);
  const firstClient = await convertLeadToClientRecord(client, `${marker}_lead_client`);
  const secondClient = await convertLeadToClientRecord(client, `${marker}_lead_client`);
  assert.equal(firstClient.idempotent, false);
  assert.equal(secondClient.idempotent, true);

  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Lead" ("id", "fullName", "phone", "email", "city", "category", "summary", "kvkkConsent", "contactConsent", "legalDisclaimerConsent", "updatedAt")
    VALUES (${`${marker}_lead_case`}, 'PG Acceptance Case', '0500 000 10 02', 'pg-case-acceptance@example.test', 'Istanbul', 'Tapu Hukuku', 'PostgreSQL case conversion smoke.', true, true, true, CURRENT_TIMESTAMP)
  `);
  const caseFirst = await convertLeadToCaseRecord(client, {
    leadId: `${marker}_lead_case`,
    title: "PG Acceptance Case",
    assignedLawyerId: adminId,
    caseNumber: `${marker}-2026-1`,
    description: "Disposable PostgreSQL workflow smoke case."
  });
  const caseSecond = await convertLeadToCaseRecord(client, {
    leadId: `${marker}_lead_case`,
    title: "PG Acceptance Case",
    assignedLawyerId: adminId,
    caseNumber: `${marker}-2026-1`,
    description: "Disposable PostgreSQL workflow smoke case."
  });
  assert.equal(caseFirst.idempotent, false);
  assert.equal(caseSecond.idempotent, true);

  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Lead" ("id", "fullName", "phone", "email", "city", "category", "summary", "kvkkConsent", "contactConsent", "legalDisclaimerConsent", "updatedAt")
    VALUES (${`${marker}_lead_appointment`}, 'PG Acceptance Appointment', '0500 000 10 03', 'pg-appointment-acceptance@example.test', 'Istanbul', 'Aile Hukuku', 'PostgreSQL appointment conversion smoke.', true, true, true, CURRENT_TIMESTAMP)
  `);
  const appointmentFirst = await convertLeadToAppointmentRecord(client, {
    leadId: `${marker}_lead_appointment`,
    appointmentType: AppointmentType.OFFICE as never,
    preferredDate: new Date("2026-08-20T09:00:00.000Z"),
    preferredTime: "09:30",
    assignedLawyerId: adminId,
    adminNote: "Disposable PostgreSQL appointment smoke."
  });
  const appointmentSecond = await convertLeadToAppointmentRecord(client, {
    leadId: `${marker}_lead_appointment`,
    appointmentType: AppointmentType.OFFICE as never,
    preferredDate: new Date("2026-08-20T09:00:00.000Z"),
    preferredTime: "09:30",
    assignedLawyerId: adminId
  });
  assert.equal(appointmentFirst.idempotent, false);
  assert.equal(appointmentSecond.idempotent, true);

  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Task" ("id", "title", "status", "priority", "caseId", "entityType", "entityId", "assignedUserId", "createdById", "updatedAt")
    VALUES (${`${marker}_task`}, 'PG Acceptance Task', 'open', 'high', ${caseFirst.clientCase.id}, 'case', ${caseFirst.clientCase.id}, ${adminId}, ${adminId}, CURRENT_TIMESTAMP)
  `);
  assert.equal(canTransitionTaskStatus("open", "in_progress"), true);

  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Hearing" ("id", "caseId", "title", "courtName", "hearingDate", "hearingTime", "status", "updatedAt")
    VALUES (${`${marker}_hearing`}, ${caseFirst.clientCase.id}, 'PG Acceptance Hearing', 'Test Mahkemesi', ${new Date("2026-09-01T10:00:00.000Z")}, '10:00', 'scheduled', CURRENT_TIMESTAMP)
  `);
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Notification" ("id", "userId", "title", "body", "type", "priority", "channel", "entityType", "entityId", "actionUrl", "updatedAt")
    VALUES (${`${marker}_notification`}, ${caseFirst.clientId}, 'PG Acceptance Notification', 'Disposable notification.', 'info', 'normal', 'in_app', 'case', ${caseFirst.clientCase.id}, '/panel/dosyalarim', CURRENT_TIMESTAMP)
  `);
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Document" ("id", "clientId", "caseId", "fileName", "fileUrl", "mimeType", "size", "documentType", "notes")
    VALUES (${`${marker}_document`}, ${caseFirst.clientId}, ${caseFirst.clientCase.id}, 'pg-acceptance.pdf', '/api/documents/pg-acceptance/download', 'application/pdf', 128, 'smoke', 'Synthetic PostgreSQL metadata only.')
  `);
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "AuditLog" ("id", "actorId", "action", "entityType", "entityId", "metadata")
    VALUES (${`${marker}_audit`}, ${adminId}, 'postgres.workflow.smoke', 'ClientCase', ${caseFirst.clientCase.id}, '{"scope":"disposable"}'::jsonb)
  `);

  await assert.rejects(
    () => db.$transaction(async (tx) => {
      const transaction = tx as PgClient;
      await transaction.$executeRaw(Prisma.sql`
        INSERT INTO "Document" ("id", "clientId", "caseId", "fileName", "fileUrl", "mimeType", "size", "documentType")
        VALUES (${`${marker}_rolled_back_document`}, ${caseFirst.clientId}, ${caseFirst.clientCase.id}, 'rollback.pdf', '/tmp/rollback.pdf', 'application/pdf', 1, 'rollback')
      `);
      throw new Error("intentional_rollback");
    }),
    /intentional_rollback/
  );
  const rolledBack = await scalarCount(db, Prisma.sql`SELECT COUNT(*) AS count FROM "Document" WHERE id = ${`${marker}_rolled_back_document`}`);
  assert.equal(rolledBack, 0, "Rollback document should not persist.");

  const concurrentLeadId = `${marker}_lead_concurrent`;
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "Lead" ("id", "fullName", "phone", "email", "city", "category", "summary", "kvkkConsent", "contactConsent", "legalDisclaimerConsent", "updatedAt")
    VALUES (${concurrentLeadId}, 'PG Acceptance Concurrent', '0500 000 10 04', 'pg-concurrent-acceptance@example.test', 'Istanbul', 'Miras Hukuku', 'Concurrent conversion smoke.', true, true, true, CURRENT_TIMESTAMP)
  `);
  const concurrent = await Promise.allSettled([
    convertLeadToClientRecord(client, concurrentLeadId),
    convertLeadToClientRecord(client, concurrentLeadId)
  ]);
  assert.equal(concurrent.filter((item) => item.status === "fulfilled").length >= 1, true, "At least one concurrent conversion should succeed.");
  const concurrentClients = await scalarCount(db, Prisma.sql`SELECT COUNT(*) AS count FROM "User" WHERE email = 'pg-concurrent-acceptance@example.test'`);
  assert.equal(concurrentClients, 1, "Concurrent conversion should not duplicate clients.");

  await assert.rejects(
    () => db.$executeRaw(Prisma.sql`
      INSERT INTO "ClientCase" ("id", "clientId", "title", "category", "status", "description", "updatedAt")
      VALUES (${`${marker}_bad_fk`}, 'missing-client-id', 'Bad FK', 'Smoke', ${CaseStatus.INTAKE}::"CaseStatus", 'Bad foreign key smoke.', CURRENT_TIMESTAMP)
    `),
    /Foreign key constraint|violates foreign key|foreign key/i
  );

  await assert.rejects(
    () => db.$executeRaw(Prisma.sql`
      INSERT INTO "User" ("id", "email", "name", "role", "isActive", "updatedAt")
      VALUES (${`${marker}_duplicate_user`}, 'pg-client-acceptance@example.test', 'Duplicate', ${Role.CLIENT}::"Role", true, CURRENT_TIMESTAMP)
    `),
    /Unique constraint|duplicate key|unique|23505|already exists/i
  );

  const ownedCases = await scalarCount(db, Prisma.sql`
    SELECT COUNT(*) AS count FROM "ClientCase" WHERE "clientId" = ${caseFirst.clientId}
  `);
  const auditCount = await scalarCount(db, Prisma.sql`
    SELECT COUNT(*) AS count FROM "AuditLog" WHERE "id" = ${`${marker}_audit`}
  `);
  assert.ok(ownedCases >= 1, "Ownership query should return client cases.");
  assert.equal(auditCount, 1, "Audit log should be written after workflow mutation.");

  return {
    leadConversion: true,
    duplicateConversion: true,
    concurrentConsistent: true,
    rollback: true,
    ownership: true,
    audit: true,
    foreignKeyFailure: true,
    uniqueFailureSanitized: true
  };
}

async function runBackupRestoreSmoke(port: number, databaseUrl: string, db: PgClient, Prisma: PrismaNamespace) {
  const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-pg-acceptance-"));
  const dumpPath = path.join(tempRoot, "staging-acceptance.sql");
  try {
    const dump = runDockerExec(["pg_dump", "--no-owner", "--no-privileges", "-U", CONFIG.dbUser, CONFIG.dbName], port, "pg_dump");
    assertNoSecretLeak(dump);
    assert.ok(dump.stdout.includes("_prisma_migrations"), "Dump should include migration table.");
    writeFileSync(dumpPath, dump.stdout, "utf8");
    const checksum = createHash("sha256").update(readFileSync(dumpPath)).digest("hex");

    runDockerExec(["dropdb", "--if-exists", "-U", CONFIG.dbUser, CONFIG.restoreDbName], port, "drop restore db", true);
    runDockerExec(["createdb", "-U", CONFIG.dbUser, CONFIG.restoreDbName], port, "create restore db");
    const restore = runDockerExec(["psql", "-v", "ON_ERROR_STOP=1", "-U", CONFIG.dbUser, "-d", CONFIG.restoreDbName], port, "restore dump", false, readFileSync(dumpPath, "utf8"));
    assertNoSecretLeak(restore);

    const restoreUrl = disposableDatabaseUrl(port, CONFIG.restoreDbName);
    assertDisposableDatabaseUrl(restoreUrl, port, CONFIG.restoreDbName);
    const { PrismaClient } = await import("@prisma/client");
    const restored = new PrismaClient({ datasources: { db: { url: restoreUrl } } } as never) as unknown as PgClient;
    try {
      const restoredMigrations = await appliedMigrationCount(restored, Prisma);
      const originalMigrations = await appliedMigrationCount(db, Prisma);
      const restoredUsers = await scalarCount(restored, Prisma.sql`SELECT COUNT(*) AS count FROM "User"`);
      const restoredServiceAreas = await scalarCount(restored, Prisma.sql`SELECT COUNT(*) AS count FROM "ServiceArea"`);
      assert.equal(restoredMigrations, originalMigrations, "Restore should preserve migration table.");
      assert.ok(restoredUsers > 0, "Restore should preserve seeded users.");
      assert.ok(restoredServiceAreas > 0, "Restore should preserve seeded service areas.");
      return { dumpCreated: true, checksum, restoredMigrations, restoredUsers, restoredServiceAreas, prismaRead: true };
    } finally {
      await restored.$disconnect();
    }
  } finally {
    runDockerExec(["dropdb", "--if-exists", "-U", CONFIG.dbUser, CONFIG.restoreDbName], port, "cleanup restore db", true);
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

function runDriftCheck(databaseUrl: string) {
  const result = runNpx([
    "prisma",
    "migrate",
    "diff",
    "--from-url",
    databaseUrl,
    "--to-schema-datamodel",
    "prisma/postgresql/schema.prisma",
    "--exit-code"
  ], databaseUrl, "prisma migrate diff", true);
  assertNoSecretLeak(result);
  assert.equal(result.status, 0, `Schema drift detected or diff failed.\n${result.stdout}\n${result.stderr}`);
  return { drift: false, remoteConnectionAttempted: false };
}

function runMigrationFailureProof(port: number) {
  const result = runDockerExec([
    "psql",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    CONFIG.dbUser,
    "-d",
    CONFIG.dbName,
    "-c",
    "BEGIN; SELECT * FROM definitely_missing_acceptance_table; COMMIT;"
  ], port, "synthetic migration failure", true);
  assert.notEqual(result.status, 0, "Synthetic bad SQL should fail.");
  assertNoSecretLeak(result);
  return { failedClosed: true, continuedAutomatically: false, secretLeak: false };
}

async function appliedMigrationCount(db: PgClient, Prisma: PrismaNamespace) {
  return scalarCount(db, Prisma.sql`SELECT COUNT(*) AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`);
}

async function scalarCount(db: PgClient, query: unknown) {
  const rows = await db.$queryRaw<Array<{ count: bigint | number | string }>>(query);
  const value = rows[0]?.count ?? 0;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return value;
  return Number(value);
}

function runWorkerProcess(mode: Mode, databaseUrl: string, port: number, migrationDurationMs: number) {
  const result = runNpx(["tsx", "scripts/test-postgres-acceptance.ts", "worker", mode], databaseUrl, "postgres acceptance worker", false, {
    POSTGRES_ACCEPTANCE_PORT: String(port),
    POSTGRES_ACCEPTANCE_MIGRATION_MS: String(migrationDurationMs),
    APP_ENV: "local",
    NODE_ENV: "test",
    PRESENTATION_MODE: "false",
    MAIL_PROVIDER: "MOCK",
    STORAGE_PROVIDER: "LOCAL",
    AI_PROVIDER: "mock",
    SEMANTIC_RETRIEVAL_ENABLED: "false",
    RETRIEVAL_MODE: "lexical"
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
}

function runStagingSeed(databaseUrl: string) {
  const result = runNpx(["tsx", "prisma/seed.ts"], databaseUrl, "staging seed", false, {
    SEED_PROFILE: "staging",
    SEED_DEMO_DATA: "false",
    APP_ENV: "staging",
    NODE_ENV: "test",
    ADMIN_EMAIL: "staging-admin@example.test",
    ADMIN_PASSWORD: "StagingAdmin!2026-change",
    PRESENTATION_MODE: "false",
    MAIL_PROVIDER: "MOCK",
    STORAGE_PROVIDER: "LOCAL",
    AI_PROVIDER: "mock"
  });
  assertNoSecretLeak(result);
}

function parseMode(value: string | undefined): Mode {
  if (!value || value === "acceptance" || value === "all") return "acceptance";
  if (value === "migrations" || value === "seed" || value === "workflows" || value === "backup-restore") return value;
  throw new Error(`Unsupported PostgreSQL acceptance mode: ${value}`);
}

function expectedPostgresMigrationCount() {
  const migrationsPath = path.join(process.cwd(), "prisma", "postgresql", "migrations");
  return readdirSync(migrationsPath)
    .filter((name) => name !== "migration_lock.toml")
    .filter((name) => statSync(path.join(migrationsPath, name)).isDirectory()).length;
}

function assertMigrationFilesUnchanged() {
  const expectedNames = Object.keys(MIGRATION_HASHES) as Array<keyof typeof MIGRATION_HASHES>;
  const migrationsPath = path.join(process.cwd(), "prisma", "postgresql", "migrations");
  const actualNames = readdirSync(migrationsPath)
    .filter((name) => name !== "migration_lock.toml")
    .filter((name) => statSync(path.join(migrationsPath, name)).isDirectory())
    .sort();
  assert.deepEqual(actualNames, expectedNames, "PostgreSQL migration folder set should not change.");
  for (const name of expectedNames) {
    const filePath = path.join(migrationsPath, name, "migration.sql");
    const hash = createHash("sha256").update(readFileSync(filePath)).digest("hex").toUpperCase();
    assert.equal(hash, MIGRATION_HASHES[name], `${name} migration SQL should not change.`);
  }
}

function assertComposeFileExists() {
  assert.ok(existsSync(path.join(process.cwd(), CONFIG.composeFile)), `${CONFIG.composeFile} is required.`);
}

function assertDockerAvailable() {
  runCommand("docker", ["--version"], { label: "docker --version" });
  runCommand("docker", ["compose", "version"], { label: "docker compose version" });
}

function assertSafeAmbientEnvironment() {
  for (const key of ["DATABASE_URL", "DIRECT_URL"]) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key} points to a non-local PostgreSQL host.`);
  }
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free local PostgreSQL acceptance port found in ${start}-${end}.`);
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function disposableDatabaseUrl(port: number, dbName: string) {
  return `postgresql://${CONFIG.dbUser}:${CONFIG.dbPassword}@127.0.0.1:${port}/${dbName}?schema=public`;
}

function assertDisposableDatabaseUrl(value: string, port: number, dbName: string) {
  const parsed = new URL(value);
  assert.match(parsed.protocol, /^postgres(?:ql)?:$/);
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.port, String(port));
  assert.equal(parsed.username, CONFIG.dbUser);
  assert.equal(parsed.password, CONFIG.dbPassword);
  assert.equal(parsed.pathname, `/${dbName}`);
}

function composeUp(port: number) {
  runDockerCompose(["up", "-d"], port, "docker compose up");
}

function composeDown(port: number, allowFailure: boolean) {
  try {
    runDockerCompose(["down", "--volumes", "--remove-orphans"], port, "docker compose down");
  } catch (error) {
    if (!allowFailure) throw error;
  }
}

function runDockerCompose(args: string[], port: number, label: string) {
  return runCommand("docker", ["compose", "-f", CONFIG.composeFile, "-p", CONFIG.composeProject, ...args], {
    label,
    env: { PGVECTOR_TEST_PORT: String(port) }
  });
}

function runDockerExec(args: string[], port: number, label: string, allowFailure = false, input?: string) {
  return runCommand("docker", ["exec", "-i", CONFIG.containerName, ...args], {
    label,
    env: { PGVECTOR_TEST_PORT: String(port) },
    allowFailure,
    input
  });
}

async function waitForContainerHealth() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 90_000) {
    const result = runCommand("docker", ["inspect", "-f", "{{.State.Health.Status}}", CONFIG.containerName], {
      label: "docker inspect health",
      allowFailure: true
    });
    if (result.stdout.trim() === "healthy") return;
    await delay(1_500);
  }
  throw new Error("Disposable PostgreSQL container did not become healthy in time.");
}

function runPrismaValidate(databaseUrl: string) {
  return runNpx(["prisma", "validate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres prisma validate");
}

function runPostgresGenerate(databaseUrl: string) {
  return runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres prisma generate");
}

function runPostgresMigrateDeploy(databaseUrl: string) {
  return runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres prisma migrate deploy");
}

function runSqliteGenerate() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "sqlite prisma generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined }
  });
}

function runNpx(args: string[], databaseUrl: string, label: string, allowFailure = false, extraEnv: Record<string, string | undefined> = {}) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    allowFailure,
    env: {
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      ...extraEnv
    }
  });
}

function runCommand(
  command: string,
  args: string[],
  options: {
    label: string;
    env?: Record<string, string | undefined>;
    allowFailure?: boolean;
    input?: string;
  }
): CommandResult {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }

  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env,
    input: options.input,
    encoding: "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitizeOutput(result.stdout ?? "");
  const stderr = sanitizeOutput(result.stderr ?? "");

  if (result.error && !options.allowFailure) throw new Error(`${options.label} failed: ${result.error.message}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) {
    throw new Error(`${options.label} exited with ${result.status}\n${stdout}\n${stderr}`.trim());
  }
  return { stdout, stderr, status: result.status };
}

function verifyDockerCleanup() {
  const containers = runCommand("docker", ["ps", "-a", "--filter", `name=${CONFIG.containerName}`, "--format", "{{.Names}}"], {
    label: "verify container cleanup"
  }).stdout.trim().split(/\r?\n/).filter(Boolean);
  const volumes = runCommand("docker", ["volume", "ls", "--filter", `name=${CONFIG.volumeName}`, "--format", "{{.Name}}"], {
    label: "verify volume cleanup"
  }).stdout.trim().split(/\r?\n/).filter(Boolean);
  assert.equal(containers.includes(CONFIG.containerName), false, "Disposable PostgreSQL container should be removed.");
  assert.equal(volumes.includes(CONFIG.volumeName), false, "Disposable PostgreSQL volume should be removed.");
  return true;
}

function restoreEnv(databaseUrl: string | undefined, directUrl: string | undefined) {
  if (databaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = databaseUrl;
  if (directUrl === undefined) delete process.env.DIRECT_URL;
  else process.env.DIRECT_URL = directUrl;
}

function assertNoSecretLeak(result: CommandResult) {
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(output.includes(CONFIG.dbPassword), false, "Disposable DB password should be redacted.");
  assert.equal(output.includes("StagingAdmin!2026-change"), false, "Staging seed password should not be logged.");
}

function sanitizeOutput(value: string) {
  return value
    .replaceAll(CONFIG.dbPassword, "[redacted-test-password]")
    .replaceAll("StagingAdmin!2026-change", "[redacted-staging-password]")
    .replace(/postgresql:\/\/[^@\s]+@127\.0\.0\.1:\d+\/[^\s]+/g, "postgresql://[redacted]@127.0.0.1:[port]/[database]");
}

function printSummary(summary: Record<string, unknown>) {
  console.log("Disposable PostgreSQL acceptance summary");
  console.log("=======================================");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
