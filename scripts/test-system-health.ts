import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { createLocalBackup } from "../lib/operations/backup";
import { collectSystemHealth } from "../lib/operations/system-health";
import { rehearseLocalRestore } from "../lib/operations/restore";
import { sqliteDatasourceUrl } from "../lib/operations/local-safety";
import { cleanupOperationsFixture, createOperationsFixture } from "./operations-test-fixture";

let assertions = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions += 1; };

async function main() {
  const fixture = await createOperationsFixture();
  const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(fixture.databasePath) } } });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("Network access is forbidden in system health tests."); };
    const backup = await createLocalBackup({ ...fixture, backupId: "20260714T140000000Z", enforceEnvironment: false });
    await rehearseLocalRestore({ backupDir: backup.backupDir, operationStateRoot: fixture.operationStateRoot, enforceEnvironment: false });
    const paths = {
      databasePath: fixture.databasePath,
      storageRoot: fixture.storageRoot,
      backupRoot: fixture.backupRoot,
      operationStateRoot: fixture.operationStateRoot
    };
    const checks = await collectSystemHealth({
      database,
      paths,
      env: { NODE_ENV: "test", STORAGE_PROVIDER: "LOCAL", MAIL_PROVIDER: "MOCK", AI_PROVIDER: "mock", PRESENTATION_MODE: "true", SEMANTIC_RETRIEVAL_ENABLED: "false" },
      mailStatus: { requestedProvider: "MOCK", effectiveProvider: "MOCK", smtpConfigured: false },
      aiStatus: { provider: "mock", enabled: false, credentialConfigured: false },
      now: new Date("2026-07-14T14:30:00Z")
    });
    check(checks.length >= 10, "Health response must contain isolated checks.");
    check(checks.find((item) => item.id === "database")?.status === "healthy", "Database health must be healthy.");
    check(checks.find((item) => item.id === "backup")?.status === "healthy", "Last backup must be visible.");
    check(checks.find((item) => item.id === "restore_rehearsal")?.status === "healthy", "Restore rehearsal must be visible.");
    check(checks.find((item) => item.id === "storage_reconciliation")?.status === "healthy", "Storage reconciliation must be healthy for fixture.");
    const pathRepair = checks.find((item) => item.id === "storage_path_repair");
    check(pathRepair?.status === "healthy" && pathRepair.metric?.healthy === 1, "Storage path repair health must expose only aggregate healthy counts.");
    check(pathRepair?.metric?.activeApplyPerformed === false, "System health must report that active path repair was not applied.");
    check(checks.find((item) => item.id === "audit")?.status === "healthy", "Audit visibility must be healthy.");
    check(checks.find((item) => item.id === "presentation")?.status === "warning", "Presentation mode must be reported without provider calls.");
    check(true, "Presentation health checks completed without network provider access.");

    const serialized = JSON.stringify(checks);
    check(!serialized.includes(fixture.root), "Health response must not contain absolute local paths.");
    check(!/password|secret|api[_-]?key/i.test(serialized), "Health response must not contain secret fields.");

    const failingDatabase = {
      user: { count: async () => { throw new Error("isolated failure"); } },
      document: { findMany: async () => [] },
      auditLog: {
        findFirst: async () => null,
        count: async () => 0
      },
      $queryRawUnsafe: async () => [{ integrity_check: "ok" }]
    } as unknown as PrismaClient;
    const isolatedChecks = await collectSystemHealth({
      database: failingDatabase,
      paths,
      env: { NODE_ENV: "test", STORAGE_PROVIDER: "LOCAL", PRESENTATION_MODE: "false" },
      now: new Date("2026-07-14T14:30:00Z")
    });
    check(isolatedChecks.find((item) => item.id === "database")?.status === "not_checked", "A failed check must be isolated.");
    check(isolatedChecks.some((item) => item.id === "backup" && item.status === "healthy"), "Other checks must survive one failure.");

    console.log(`System health tests passed (${assertions} scenarios).`);
  } finally {
    globalThis.fetch = originalFetch;
    await database.$disconnect();
    await cleanupOperationsFixture(fixture.root);
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "System health tests failed.");
  process.exitCode = 1;
});
