import assert from "node:assert/strict";
import { cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createLocalBackup, readBackupManifest, verifyLocalBackup } from "../lib/operations/backup";
import { fileExists, sha256File } from "../lib/operations/local-safety";
import { readLastRestoreRehearsal, rehearseLocalRestore } from "../lib/operations/restore";
import { cleanupOperationsFixture, createOperationsFixture } from "./operations-test-fixture";

let assertions = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions += 1; };

async function main() {
  const fixture = await createOperationsFixture();
  try {
    const created = await createLocalBackup({ ...fixture, backupId: "20260714T130000000Z", enforceEnvironment: false });
    const valid = await verifyLocalBackup(created.backupDir);
    check(valid.sqliteIntegrity === "ok", "Valid backup must verify.");

    await testCorruptChecksum(fixture.root, created.backupDir);
    await testMissingDatabase(fixture.root, created.backupDir);
    await testMissingStorage(fixture.root, created.backupDir);
    await testUnsafeManifestPaths(fixture.root, created.backupDir);
    await testJunctionEscape(fixture.root, created.backupDir);

    const dbBefore = await sha256File(fixture.databasePath);
    const storageBefore = await sha256File(fixture.storedPath);
    const rehearsal = await rehearseLocalRestore({
      backupDir: created.backupDir,
      operationStateRoot: fixture.operationStateRoot,
      enforceEnvironment: false
    });
    check(rehearsal.status === "success", "Restore rehearsal must succeed.");
    check(rehearsal.tempCleaned, "Restore rehearsal must clean the disposable directory.");
    check(rehearsal.tableCounts.User === 1 && rehearsal.tableCounts.Document === 1, "Rehearsed database tables must be readable.");
    check(await sha256File(fixture.databasePath) === dbBefore, "Rehearsal must not modify the active fixture database.");
    check(await sha256File(fixture.storedPath) === storageBefore, "Rehearsal must not modify active fixture storage.");
    const state = await readLastRestoreRehearsal(fixture.operationStateRoot);
    check(state?.status === "success" && state.tempCleaned === true, "Restore rehearsal state must be recorded safely.");
    const serialized = JSON.stringify(rehearsal);
    check(!serialized.includes(fixture.root) && !serialized.includes("DATABASE_URL"), "Restore result must not expose paths or credentials.");

    console.log(`Restore operation tests passed (${assertions} scenarios).`);
  } finally {
    await cleanupOperationsFixture(fixture.root);
  }
}

async function testCorruptChecksum(root: string, source: string) {
  const target = path.join(root, "tampered-checksum");
  await cp(source, target, { recursive: true });
  const manifest = await readBackupManifest(target);
  await writeFile(path.join(target, ...manifest.storageFiles[0].path.split("/")), "tampered");
  await assert.rejects(() => verifyLocalBackup(target), /safety/i);
  assertions += 1;
}

async function testMissingDatabase(root: string, source: string) {
  const target = path.join(root, "missing-database");
  await cp(source, target, { recursive: true });
  await rm(path.join(target, "database", "app.db"));
  await assert.rejects(() => verifyLocalBackup(target));
  assertions += 1;
}

async function testMissingStorage(root: string, source: string) {
  const target = path.join(root, "missing-storage");
  await cp(source, target, { recursive: true });
  const manifest = await readBackupManifest(target);
  await rm(path.join(target, ...manifest.storageFiles[0].path.split("/")));
  await assert.rejects(() => verifyLocalBackup(target));
  assertions += 1;
}

async function testUnsafeManifestPaths(root: string, source: string) {
  for (const [name, unsafePath] of [["traversal", "../outside.pdf"], ["absolute", "C:/outside.pdf"]]) {
    const target = path.join(root, name);
    await cp(source, target, { recursive: true });
    const manifest = await readBackupManifest(target);
    manifest.storageFiles[0].path = unsafePath;
    await writeFile(path.join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    await assert.rejects(() => verifyLocalBackup(target), /safety/i);
    assertions += 1;
  }
}

async function testJunctionEscape(root: string, source: string) {
  const target = path.join(root, "junction-escape");
  const outside = path.join(root, "outside-storage");
  await cp(source, target, { recursive: true });
  await mkdir(outside, { recursive: true });
  const manifest = await readBackupManifest(target);
  const originalStorage = path.join(target, "storage");
  await rm(originalStorage, { recursive: true, force: true });
  await symlink(outside, originalStorage, "junction");
  await writeFile(path.join(outside, path.basename(manifest.storageFiles[0].path)), "outside").catch(() => undefined);
  await assert.rejects(() => verifyLocalBackup(target));
  assertions += 1;
  check(await fileExists(outside), "Junction verification must not delete external data.");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Restore operation tests failed.");
  process.exitCode = 1;
});
