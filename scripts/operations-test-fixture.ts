import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { sha256File, sqliteDatasourceUrl } from "../lib/operations/local-safety";

export type OperationsFixture = Awaited<ReturnType<typeof createOperationsFixture>>;

export async function createOperationsFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "rasit-ops-test-"));
  const databasePath = path.join(root, "fixture.db");
  const storageRoot = path.join(root, "uploads");
  const backupRoot = path.join(root, "backups");
  const operationStateRoot = path.join(root, "operations");
  await mkdir(path.join(storageRoot, "documents"), { recursive: true });

  const client = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(databasePath) } } });
  try {
    await client.$executeRawUnsafe('CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "email" TEXT, "notes" TEXT, "isActive" INTEGER NOT NULL DEFAULT 1)');
    await client.$executeRawUnsafe('CREATE TABLE "Lead" ("id" TEXT PRIMARY KEY, "fullName" TEXT NOT NULL, "internalNote" TEXT, "sourcePath" TEXT)');
    await client.$executeRawUnsafe('CREATE TABLE "ClientCase" ("id" TEXT PRIMARY KEY, "clientId" TEXT NOT NULL, "description" TEXT NOT NULL DEFAULT \'\', "notes" TEXT, "leadId" TEXT)');
    await client.$executeRawUnsafe('CREATE TABLE "Document" ("id" TEXT PRIMARY KEY, "leadId" TEXT, "clientId" TEXT, "caseId" TEXT, "fileName" TEXT NOT NULL DEFAULT \'fixture.pdf\', "fileUrl" TEXT NOT NULL, "mimeType" TEXT NOT NULL, "size" INTEGER NOT NULL, "documentType" TEXT NOT NULL DEFAULT \'Fixture\', "aiExtractedSummary" TEXT, "notes" TEXT, "isActive" INTEGER NOT NULL DEFAULT 1, "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    await client.$executeRawUnsafe('CREATE TABLE "AuditLog" ("id" TEXT PRIMARY KEY, "actorId" TEXT, "action" TEXT NOT NULL, "entityType" TEXT NOT NULL DEFAULT \'Fixture\', "entityId" TEXT, "metadata" TEXT, "ipAddress" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    await client.$executeRawUnsafe('CREATE TABLE "_prisma_migrations" ("id" TEXT PRIMARY KEY)');
    await client.$executeRawUnsafe('INSERT INTO "User" ("id", "email", "isActive") VALUES (\'fixture-user\', \'fixture@example.test\', 1)');
    await client.$executeRawUnsafe('INSERT INTO "Lead" ("id", "fullName") VALUES (\'fixture-lead\', \'Sentetik Başvuru\')');
    await client.$executeRawUnsafe('INSERT INTO "ClientCase" ("id", "clientId", "description", "leadId") VALUES (\'fixture-case\', \'fixture-user\', \'Synthetic case\', \'fixture-lead\')');
    await client.$executeRawUnsafe('INSERT INTO "AuditLog" ("id", "action") VALUES (\'fixture-audit\', \'fixture.created\')');
  } finally {
    await client.$disconnect();
  }

  const storedKey = "documents/11111111-1111-4111-8111-111111111111.pdf";
  const storedPath = path.join(storageRoot, ...storedKey.split("/"));
  const contents = Buffer.from("%PDF-1.7\nSYNTHETIC OPERATIONS FIXTURE\n", "utf8");
  await writeFile(storedPath, contents);
  const documentClient = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(databasePath) } } });
  try {
    await documentClient.$executeRawUnsafe(
      `INSERT INTO "Document" ("id", "fileUrl", "mimeType", "size", "isActive") VALUES ('fixture-document', '/uploads/${storedKey}', 'application/pdf', ${contents.length}, 1)`
    );
  } finally {
    await documentClient.$disconnect();
  }

  return {
    root,
    databasePath,
    storageRoot,
    backupRoot,
    operationStateRoot,
    storedKey,
    storedPath,
    databaseChecksum: await sha256File(databasePath),
    storageChecksum: await sha256File(storedPath)
  };
}

export async function cleanupOperationsFixture(root: string) {
  const tempRoot = path.resolve(os.tmpdir());
  const target = path.resolve(root);
  const relative = path.relative(tempRoot, target);
  if (!relative.startsWith("rasit-ops-test-") || path.isAbsolute(relative)) throw new Error("Unsafe fixture cleanup path.");
  await rm(target, { recursive: true, force: true });
}
