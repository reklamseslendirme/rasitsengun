import assert from "node:assert/strict";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createLocalBackup, planLocalBackup, readBackupManifest, verifyLocalBackup } from "../lib/operations/backup";
import { planBackupRetention } from "../lib/operations/backup-retention";
import { assertLocalOperationsEnvironment, fileExists, isSafeSqlIdentifier, resolveActiveSqlitePath, sha256File } from "../lib/operations/local-safety";
import { cleanupOperationsFixture, createOperationsFixture } from "./operations-test-fixture";

let assertions = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions += 1; };

async function main() {
  testSqlIdentifiers();
  const fixture = await createOperationsFixture();
  try {
    assert.throws(() => resolveActiveSqlitePath({ databaseUrl: "postgresql://example.invalid/database" }), /safety/i);
    assertions += 1;
    assert.throws(() => assertLocalOperationsEnvironment({ NODE_ENV: "production", STORAGE_PROVIDER: "LOCAL" }), /safety/i);
    assertions += 1;
    await writeFile(path.join(fixture.root, ".env"), "SECRET=must-not-copy\n");
    await mkdir(path.join(fixture.root, ".next"), { recursive: true });
    await writeFile(path.join(fixture.root, ".next", "cache.bin"), "cache");

    const plan = await planLocalBackup({ ...fixture, enforceEnvironment: false });
    check(plan.writesPerformed === false, "Backup plan must be read-only.");
    check(!(await fileExists(fixture.backupRoot)), "Backup plan must not create the backup root.");
    check(plan.storageFileCount === 1 && plan.storageTotalBytes > 0, "Backup plan must report storage totals.");

    const backupId = "20260714T120000000Z";
    const created = await createLocalBackup({ ...fixture, backupId, enforceEnvironment: false });
    check(created.manifest.status === "complete", "Backup create must finish as complete.");
    check(created.manifest.databaseChecksum === await sha256File(path.join(created.backupDir, "database", "app.db")), "Database checksum must match.");
    check(created.manifest.storageFiles[0]?.checksum === await sha256File(path.join(created.backupDir, ...created.manifest.storageFiles[0].path.split("/"))), "Storage checksum must match.");
    check(created.manifest.storageFileCount === 1, "Manifest must contain the synthetic storage file.");
    const manifestText = await readFile(path.join(created.backupDir, "manifest.json"), "utf8");
    check(!manifestText.includes(fixture.root) && !manifestText.includes("must-not-copy"), "Manifest must not expose paths or secrets.");
    const backupFiles = await listFiles(created.backupDir);
    check(!backupFiles.some((item) => item.includes(".env") || item.includes(".next")), "Sensitive and cache files must be excluded.");
    const verification = await verifyLocalBackup(created.backupDir);
    check(verification.sqliteIntegrity === "ok" && verification.verifiedFiles === 3, "Created backup must verify.");
    check(verification.manifest.requiredTables.includes("_prisma_migrations"), "Prisma migration table must remain in the verified manifest.");
    await testUnsafeTableManifest(fixture.root, created.backupDir);
    await assert.rejects(() => createLocalBackup({ ...fixture, backupId, enforceEnvironment: false }), /safety/i);
    assertions += 1;

    const invalidDatabase = path.join(fixture.root, "invalid.db");
    await writeFile(invalidDatabase, "not sqlite");
    const incompleteId = "20260714T120001000Z";
    await assert.rejects(() => createLocalBackup({
      databasePath: invalidDatabase,
      storageRoot: fixture.storageRoot,
      backupRoot: fixture.backupRoot,
      backupId: incompleteId,
      enforceEnvironment: false
    }));
    assertions += 1;
    const incomplete = await readBackupManifest(path.join(fixture.backupRoot, incompleteId));
    check(incomplete.status === "incomplete", "Failed backup must not be marked complete.");

    for (let index = 2; index <= 10; index += 1) {
      const id = `202607${String(index).padStart(2, "0")}T120000000Z`;
      const target = path.join(fixture.backupRoot, id);
      await cp(created.backupDir, target, { recursive: true });
      const manifest = await readBackupManifest(target);
      manifest.createdAt = `2026-07-${String(index).padStart(2, "0")}T12:00:00.000Z`;
      await writeFile(path.join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const beforeRetention = await listFiles(fixture.backupRoot);
    const retention = await planBackupRetention(fixture.backupRoot, new Date("2026-07-14T12:00:00Z"));
    const afterRetention = await listFiles(fixture.backupRoot);
    check(retention.writesPerformed === false, "Retention planning must not delete backups.");
    check(retention.retained.length > 0 && retention.deletionCandidates.length > 0, "Retention must classify retained and candidate backups.");
    check(JSON.stringify(beforeRetention) === JSON.stringify(afterRetention), "Retention plan must leave files unchanged.");

    console.log(`Backup operation tests passed (${assertions} scenarios).`);
  } finally {
    await cleanupOperationsFixture(fixture.root);
  }
}

async function testUnsafeTableManifest(root: string, source: string) {
  const target = path.join(root, "unsafe-table-manifest");
  await cp(source, target, { recursive: true });
  const manifest = await readBackupManifest(target);
  manifest.requiredTables.push('table";DROP TABLE');
  await writeFile(path.join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await assert.rejects(() => verifyLocalBackup(target), /safety/i);
  assertions += 1;
}

function testSqlIdentifiers() {
  for (const value of ["_prisma_migrations", "_leading_underscore", "normal_table_123", "User", "KnowledgeDocument", "audit_log"]) {
    check(isSafeSqlIdentifier(value), `${value} must be accepted as a safe SQLite identifier.`);
  }
  for (const value of ["", "1invalid", "table-name", "table name", "table;DROP TABLE", "schema.table", "table\"name", "table`name", "table/name", "table\\name", `table${String.fromCharCode(0)}name`, `table${String.fromCharCode(10)}name`]) {
    check(!isSafeSqlIdentifier(value), "Unsafe SQLite identifier must be rejected.");
  }
}

async function listFiles(root: string) {
  if (!(await fileExists(root))) return [];
  const result: string[] = [];
  async function walk(current: string) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else result.push(path.relative(root, absolute).split(path.sep).join("/"));
    }
  }
  await walk(root);
  return result.sort();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Backup operation tests failed.");
  process.exitCode = 1;
});
