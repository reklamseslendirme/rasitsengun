import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { createLocalBackup, verifyLocalBackup } from "../lib/operations/backup";
import { resolveActiveSqlitePath, sha256File, sqliteDatasourceUrl } from "../lib/operations/local-safety";
import {
  assertActiveStoragePathRepairDisabled,
  createStoragePathRepairPlan,
  normalizeStoragePath,
  publicStoragePathRepairPlan,
  rehearseStoragePathRepair
} from "../lib/operations/storage-path-repair";
import { cleanupOperationsFixture, createOperationsFixture } from "./operations-test-fixture";

let assertions = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions += 1; };

async function main() {
  testNormalization();
  const fixture = await createOperationsFixture();
  try {
    const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(fixture.databasePath) } } });
    const physicalKeys = [
      "documents/22222222-2222-4222-8222-222222222222.pdf",
      "documents/33333333-3333-4333-8333-333333333333.pdf",
      "documents/44444444-4444-4444-8444-444444444444.pdf"
    ];
    for (const key of physicalKeys) {
      const target = path.join(fixture.storageRoot, ...key.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "%PDF-1.7\nPATH REPAIR FIXTURE\n");
    }
    const duplicateKey = physicalKeys[2];
    try {
      const rows = [
        ["repair-leading", `/documents/${path.basename(physicalKeys[0])}`],
        ["repair-backslash", physicalKeys[1].replaceAll("/", "\\")],
        ["repair-duplicate-a", `/uploads/${duplicateKey}`],
        ["repair-duplicate-b", duplicateKey],
        ["repair-missing", "/missing-documents/sensitive-client-name.pdf"],
        ["repair-invalid", "../outside/secret.pdf"]
      ];
      for (const [id, fileUrl] of rows) {
        await database.$executeRawUnsafe(
          'INSERT INTO "Document" ("id", "fileUrl", "mimeType", "size", "isActive") VALUES (?, ?, ?, ?, 1)',
          id,
          fileUrl,
          "application/pdf",
          31
        );
      }
      const documents = await database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
      const dbBefore = await sha256File(fixture.databasePath);
      const storageBefore = await sha256File(fixture.storedPath);
      const plan = await createStoragePathRepairPlan({ storageRoot: fixture.storageRoot, documents, now: new Date("2026-07-14T20:00:00Z") });
      check(await sha256File(fixture.databasePath) === dbBefore, "Plan must not write to the active database.");
      check(await sha256File(fixture.storedPath) === storageBefore, "Plan must not move or modify active storage files.");
      check(plan.summary.physicalMissing === 2, "Missing and invalid records must not be treated as physical files.");
      check(plan.summary.duplicateRecords === 2, "Normalization collisions must require manual review.");
      check(plan.entries.find((item) => item.documentId === "repair-missing")?.action === "missing_file", "Missing physical files must be classified safely.");
      check(plan.entries.find((item) => item.documentId === "repair-duplicate-a")?.action === "manual_review", "Collisions must not be auto-repaired.");
      check(plan.entries.find((item) => item.documentId === "repair-invalid")?.confidence === "unrepairable", "Traversal paths must be unrepairable.");

      const publicPlan = JSON.stringify(publicStoragePathRepairPlan(plan));
      check(!publicPlan.includes(fixture.root), "Repair reports must not expose absolute paths.");
      check(!publicPlan.includes("sensitive-client-name"), "Repair reports must not expose sensitive filenames.");

      const backup = await createLocalBackup({ ...fixture, backupId: "20260714T200000000Z", enforceEnvironment: false });
      const verification = await verifyLocalBackup(backup.backupDir);
      check(verification.sqliteIntegrity === "ok", "Repair rehearsal backup must pass checksum and SQLite verification.");
      check(!JSON.stringify(verification.manifest).match(/\.env|password|secret_access/i), "Backup manifest must not contain env or credential material.");

      const rehearsal = await rehearseStoragePathRepair({
        backupDir: backup.backupDir,
        activeDatabasePath: fixture.databasePath,
        activeStorageRoot: fixture.storageRoot,
        operationStateRoot: fixture.operationStateRoot,
        enforceEnvironment: false
      });
      check(rehearsal.updated === 2, "Only safe non-colliding records must be updated in the disposable database.");
      check(rehearsal.manualReview >= 3, "Missing and collision records must remain for manual review.");
      check(rehearsal.unrepairable === 1, "Unrepairable records must remain unchanged.");
      check(rehearsal.afterProblematic <= rehearsal.beforeProblematic, "Reconciliation problems must not increase after rehearsal.");
      check(rehearsal.newErrors === 0, "Rehearsal must not introduce new path errors.");
      check(rehearsal.tempCleaned, "Disposable restore must be removed after rehearsal.");
      check(rehearsal.activeDatabaseUnchanged, "Active database checksum must remain unchanged.");
      check(rehearsal.activeStorageUnchanged, "Active storage checksum must remain unchanged.");
      check(rehearsal.activeApplyPerformed === false, "Active apply must not run during rehearsal.");
      check(await sha256File(fixture.databasePath) === dbBefore, "Active database must remain byte-identical after rehearsal.");
      check(await sha256File(fixture.storedPath) === storageBefore, "Active storage must remain byte-identical after rehearsal.");
    } finally {
      await database.$disconnect();
    }
  } finally {
    await cleanupOperationsFixture(fixture.root);
  }

  assert.throws(() => assertActiveStoragePathRepairDisabled(), /safety/i);
  assertions += 1;
  assert.throws(() => resolveActiveSqlitePath({ databaseUrl: "postgresql://remote.invalid/db" }), /safety/i);
  assertions += 1;
  console.log(`Storage path repair tests passed (${assertions} scenarios).`);
}

function testNormalization() {
  const key = "documents/11111111-1111-4111-8111-111111111111.pdf";
  check(normalizeStoragePath(key).storageKey === key, "Healthy relative keys must remain unchanged.");
  check(normalizeStoragePath(`/${key}`).storageKey === key, "A leading slash must be normalized.");
  check(normalizeStoragePath(key.replaceAll("/", "\\")).storageKey === key, "Backslashes must be normalized.");
  check(normalizeStoragePath(`documents//${path.basename(key)}`).storageKey === key, "Repeated slashes must be removed.");
  check(normalizeStoragePath(`documents/./${path.basename(key)}`).storageKey === key, "Dot segments must be removed.");
  check(normalizeStoragePath("documents/../outside.pdf").storageKey === null, "Traversal must be rejected.");
  check(normalizeStoragePath("C:\\uploads\\outside.pdf").storageKey === null, "Windows drive paths must be rejected.");
  check(normalizeStoragePath("\\\\server\\share\\outside.pdf").storageKey === null, "UNC paths must be rejected.");
  check(normalizeStoragePath("https://example.test/outside.pdf").storageKey === null, "URL paths must be rejected.");
  check(normalizeStoragePath(`documents/${String.fromCharCode(0)}outside.pdf`).storageKey === null, "Null bytes must be rejected.");
  check(normalizeStoragePath("../../outside.pdf").storageKey === null, "Storage-root escapes must be rejected.");
  check(normalizeStoragePath(`/uploads/${key}`).storageKey === key, "Current uploads URLs must yield a relative storage key.");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Storage path repair tests failed.");
  process.exitCode = 1;
});
