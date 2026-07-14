import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { createLocalBackup } from "../lib/operations/backup";
import { sha256File, sqliteDatasourceUrl } from "../lib/operations/local-safety";
import {
  applyApprovedMissingDocumentDemoCleanup,
  assertActiveMissingDocumentApplyDisabled,
  createMissingDocumentsRemediationPlan,
  loadMissingDocumentRecords,
  publicMissingDocumentRemediationPlan,
  rehearseMissingDocumentRemediation,
  type MissingDocumentRecord,
  type SafeSearchRoot
} from "../lib/operations/missing-documents-remediation";
import { cleanupOperationsFixture, createOperationsFixture } from "./operations-test-fixture";

let assertions = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions += 1; };

async function main() {
  await testPlanning();
  await testDisposableRehearsal();
  await testApprovedApply();
  assert.throws(() => assertActiveMissingDocumentApplyDisabled(), /safety/i);
  assertions += 1;
  console.log(`Missing document remediation tests passed (${assertions} scenarios).`);
}

async function testApprovedApply() {
  const fixture = await createOperationsFixture();
  const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(fixture.databasePath) } } });
  try {
    for (const id of ["presentation-demo-document-a", "presentation-demo-document-b"]) {
      await database.$executeRawUnsafe(
        'INSERT INTO "Document" ("id", "fileName", "fileUrl", "mimeType", "size", "documentType", "notes", "isActive") VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
        id,
        `${id}.pdf`,
        `/presentation-demo/PRESENTATION_DEMO_2026/${id}.pdf`,
        "application/pdf",
        128000,
        "Demo",
        "PRESENTATION_DEMO_2026 metadata only"
      );
    }
    const backup = await createLocalBackup({ ...fixture, backupId: "20260714T220000000Z", enforceEnvironment: false });
    const documents = await loadMissingDocumentRecords(database);
    const plan = await createMissingDocumentsRemediationPlan({
      storageRoot: fixture.storageRoot,
      documents,
      searchRoots: [
        { kind: "active_uploads", root: fixture.storageRoot },
        { kind: "backup_storage", root: path.join(backup.backupDir, "storage") }
      ]
    });
    const beforeStorage = await storageChecksumForFixture(fixture.storageRoot);
    const result = await applyApprovedMissingDocumentDemoCleanup({
      backupDir: backup.backupDir,
      backupId: backup.backupId,
      activeDatabasePath: fixture.databasePath,
      activeStorageRoot: fixture.storageRoot,
      operationStateRoot: fixture.operationStateRoot,
      expectedPlanId: plan.planId,
      expectedRecordIds: plan.entries.map((entry) => entry.recordId),
      expectedTotalDocuments: 3,
      expectedDeleteCount: 2,
      expectedBranch: "main",
      expectedHead: "8715594",
      userApproval: "6 demo kaydının temizlenmesini onaylıyorum.",
      enforceEnvironment: false
    });
    check(result.removedDemoMetadata === 2, "Approved apply must remove exactly the expected demo metadata records.");
    check(result.beforeDocumentCount === 3 && result.afterDocumentCount === 1, "Approved apply must reduce only document metadata count.");
    check(result.beforeMissing === 2 && result.afterMissing === 0, "Approved apply must clear missing demo metadata problems.");
    check(result.beforeReconciliationIssues === 2 && result.afterReconciliationIssues === 0, "Approved apply must clear reconciliation issues.");
    check(result.physicalFileCountBefore === result.physicalFileCountAfter, "Approved apply must not change physical storage file count.");
    check(result.activeStorageUnchanged, "Approved apply must preserve active storage checksum.");
    check(result.auditCreated, "Approved apply must create a safe aggregate audit record.");
    check(result.fileOperationsPerformed === false, "Approved apply must not perform file operations.");
    check(await storageChecksumForFixture(fixture.storageRoot) === beforeStorage, "Storage checksum must remain stable after approved apply.");
    const remaining = await database.document.findMany({ select: { id: true } });
    check(remaining.length === 1 && remaining[0]?.id === "fixture-document", "Approved apply must keep healthy metadata.");
  } finally {
    await database.$disconnect();
    await cleanupOperationsFixture(fixture.root);
  }
}

async function testPlanning() {
  const root = await mkdtemp(path.join(os.tmpdir(), "rasit-missing-docs-test-"));
  const activeRoot = path.join(root, "active-uploads");
  const backupRoot = path.join(root, "backup-storage");
  const outsideRoot = path.join(root, "outside");
  const exactContent = Buffer.from("%PDF-1.7\nEXACT\n", "utf8");
  const wrongSizeContent = Buffer.from("%PDF-1.7\nWRONG-SIZE\n", "utf8");
  const candidateContent = Buffer.from("%PDF-1.7\nCANDIDATE\n", "utf8");
  try {
    await writeStorageFile(activeRoot, "documents/healthy.pdf", Buffer.from("%PDF-1.7\nHEALTHY\n", "utf8"));
    await writeStorageFile(backupRoot, "documents/exact.pdf", exactContent);
    await writeStorageFile(backupRoot, "documents/wrong-size.pdf", wrongSizeContent);
    await writeStorageFile(backupRoot, "archive/candidate-a.pdf", candidateContent);
    await writeStorageFile(backupRoot, "legacy/candidate-b.pdf", candidateContent);
    await writeStorageFile(outsideRoot, "documents/outside.pdf", exactContent);

    const documents: MissingDocumentRecord[] = [
      documentRecord("healthy", "/uploads/documents/healthy.pdf", 16, { caseId: "case-1" }),
      documentRecord("exact", "/uploads/documents/exact.pdf", exactContent.length, { caseId: "case-2" }),
      documentRecord("wrong-size", "/uploads/documents/wrong-size.pdf", 18, { caseId: "case-3" }),
      documentRecord("multi-candidate", "/uploads/documents/multi-candidate.pdf", candidateContent.length, { caseId: "case-4" }),
      documentRecord("missing-business", "/uploads/documents/business-missing.pdf", 123, { clientId: "client-1" }),
      documentRecord("presentation-demo-document-01", "/presentation-demo/PRESENTATION_DEMO_2026/belge-01.pdf", 128000, { notes: "PRESENTATION_DEMO_2026 metadata only" }),
      documentRecord("orphan", "/uploads/documents/orphan.pdf", 456),
      documentRecord("unsafe", "../outside/secret-client-file.pdf", 456, { caseId: "case-5" })
    ];
    const searchRoots: SafeSearchRoot[] = [
      { kind: "active_uploads", root: activeRoot },
      { kind: "backup_storage", root: backupRoot }
    ];
    const beforeActiveChecksum = await sha256File(path.join(activeRoot, "documents", "healthy.pdf"));
    const plan = await createMissingDocumentsRemediationPlan({
      storageRoot: activeRoot,
      documents,
      searchRoots,
      now: new Date("2026-07-14T21:00:00Z")
    });

    check(plan.summary.totalDocuments === 8, "Plan must inspect all metadata records.");
    check(plan.summary.missingDocuments === 7, "Healthy records must be excluded from missing-document remediation.");
    check(plan.entries.find((entry) => entry.documentId === "exact")?.class === "recoverable_exact", "Single exact path/size match must be recoverable_exact.");
    check(plan.entries.find((entry) => entry.documentId === "wrong-size")?.class !== "recoverable_exact", "Same-name wrong-size files must not be exact matches.");
    check(plan.entries.find((entry) => entry.documentId === "multi-candidate")?.class === "recoverable_candidate", "Multiple same-size extension candidates must require manual candidate review.");
    check(plan.entries.find((entry) => entry.documentId === "missing-business")?.class === "business_record_missing_file", "Linked business metadata without a file must be preserved for manual reupload.");
    check(plan.entries.find((entry) => entry.documentId === "presentation-demo-document-01")?.class === "demo_stale_record", "Presentation fixture metadata must be classified as demo stale.");
    check(plan.entries.find((entry) => entry.documentId === "orphan")?.class === "orphan_metadata", "Unlinked metadata without a file must be orphan metadata.");
    check(plan.entries.find((entry) => entry.documentId === "unsafe")?.class === "unresolved", "Unsafe metadata paths must remain unresolved.");
    check(plan.summary.recoverableExact === 1, "Recoverable exact summary must be counted.");
    check(plan.summary.recoverableCandidate === 1, "Recoverable candidate summary must be counted.");
    check(plan.summary.demoStaleRecord === 1, "Demo stale summary must be counted.");
    check(plan.summary.businessRecordMissingFile === 2, "Business missing summary must include wrong-size and missing linked records.");
    check(plan.summary.orphanMetadata === 1, "Orphan metadata summary must be counted.");
    check(plan.summary.unresolved === 1, "Unresolved summary must be counted.");
    check(plan.summary.automaticApplyEligible === 1, "Only high-confidence exact matches can become automatic apply candidates later.");
    check(plan.summary.userApprovalEligible === 1, "Only high-confidence demo removals can become user-approval candidates later.");
    check(await sha256File(path.join(activeRoot, "documents", "healthy.pdf")) === beforeActiveChecksum, "Planning must not modify active storage files.");

    const publicPlan = JSON.stringify(publicMissingDocumentRemediationPlan(plan));
    check(!publicPlan.includes(root), "Public remediation reports must not expose absolute paths.");
    check(!publicPlan.includes("secret-client-file"), "Public remediation reports must not expose sensitive filenames.");
    check(!publicPlan.includes("outside.pdf"), "Files outside allowed roots must not become candidates.");
    check(plan.allowedSearchRootKinds.includes("active_uploads") && plan.allowedSearchRootKinds.includes("backup_storage"), "Allowed search root kinds must be explicit.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function testDisposableRehearsal() {
  const fixture = await createOperationsFixture();
  const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(fixture.databasePath) } } });
  try {
    const recoveredContent = Buffer.from("%PDF-1.7\nRECOVERED\n", "utf8");
    await database.$executeRawUnsafe(
      'INSERT INTO "Document" ("id", "clientId", "caseId", "fileName", "fileUrl", "mimeType", "size", "documentType", "notes", "isActive") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      "missing-exact",
      "fixture-user",
      "fixture-case",
      "sensitive-real-name.pdf",
      "/uploads/documents/recovered.pdf",
      "application/pdf",
      recoveredContent.length,
      "Fixture",
      "Business metadata"
    );
    await database.$executeRawUnsafe(
      'INSERT INTO "Document" ("id", "fileName", "fileUrl", "mimeType", "size", "documentType", "notes", "isActive") VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      "presentation-demo-document-99",
      "presentation-demo-secret.pdf",
      "/presentation-demo/PRESENTATION_DEMO_2026/belge-99.pdf",
      "application/pdf",
      128000,
      "Demo",
      "PRESENTATION_DEMO_2026 metadata only"
    );
    await database.$executeRawUnsafe(
      'INSERT INTO "AuditLog" ("id", "action", "entityType", "entityId") VALUES (?, ?, ?, ?)',
      "audit-document",
      "document.created",
      "Document",
      "missing-exact"
    );
    const backup = await createLocalBackup({ ...fixture, backupId: "20260714T210000000Z", enforceEnvironment: false });
    await writeStorageFile(fixture.storageRoot, "documents/recovered.pdf", recoveredContent);
    const databaseChecksum = await sha256File(fixture.databasePath);
    const storageChecksum = await storageChecksumForFixture(fixture.storageRoot);
    const loaded = await loadMissingDocumentRecords(database);
    check(loaded.some((record) => record.id === "missing-exact" && record.auditEvents === 1), "Audit event counts must be summarized without metadata content.");

    const rehearsal = await rehearseMissingDocumentRemediation({
      backupDir: backup.backupDir,
      activeDatabasePath: fixture.databasePath,
      activeStorageRoot: fixture.storageRoot,
      operationStateRoot: fixture.operationStateRoot,
      enforceEnvironment: false
    });
    check(rehearsal.restoredFiles === 1, "Rehearsal must restore only high-confidence exact files in the disposable copy.");
    check(rehearsal.removedDemoMetadata === 1, "Rehearsal may remove high-confidence demo stale metadata only in the disposable copy.");
    check(rehearsal.changedRecords === 2, "Rehearsal changed record count must include exact restore and demo cleanup.");
    check(rehearsal.afterMissing < rehearsal.beforeMissing, "Disposable remediation must reduce missing-document problems.");
    check(rehearsal.duplicateStorageKeys === 0, "Rehearsal must not create duplicate storage keys.");
    check(rehearsal.unsafePaths === 0, "Rehearsal must not create root escapes or unsafe paths.");
    check(rehearsal.healthyRecordsPreserved, "Healthy records must remain healthy during rehearsal.");
    check(rehearsal.activeApplyPerformed === false, "Active apply must remain disabled during rehearsal.");
    check(rehearsal.activeDatabaseUnchanged, "Rehearsal must not modify the active database.");
    check(rehearsal.activeStorageUnchanged, "Rehearsal must not modify active storage.");
    check(await sha256File(fixture.databasePath) === databaseChecksum, "Active database checksum must remain byte-identical.");
    check(await storageChecksumForFixture(fixture.storageRoot) === storageChecksum, "Active storage checksum must remain byte-identical.");

    const activeDemoRecord = await database.document.findUnique({ where: { id: "presentation-demo-document-99" }, select: { id: true } });
    check(Boolean(activeDemoRecord), "Demo stale metadata must remain in the active DB after disposable rehearsal.");
  } finally {
    await database.$disconnect();
    await cleanupOperationsFixture(fixture.root);
  }
}

function documentRecord(id: string, fileUrl: string, size: number, overrides: Partial<MissingDocumentRecord> = {}): MissingDocumentRecord {
  return {
    id,
    fileName: `${id}.pdf`,
    fileUrl,
    mimeType: "application/pdf",
    size,
    documentType: "Fixture",
    notes: null,
    aiExtractedSummary: null,
    isActive: true,
    uploadedAt: new Date("2026-07-14T21:00:00Z"),
    leadId: null,
    clientId: null,
    caseId: null,
    auditEvents: 0,
    ...overrides
  };
}

async function writeStorageFile(root: string, key: string, contents: Buffer) {
  const target = path.join(root, ...key.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
}

async function storageChecksumForFixture(root: string) {
  const files = [
    path.join(root, "documents", "11111111-1111-4111-8111-111111111111.pdf"),
    path.join(root, "documents", "recovered.pdf")
  ];
  const hashes = await Promise.all(files.map(async (file) => sha256File(file).catch((error) => {
    if (error instanceof Error) return "missing";
    throw error;
  })));
  return hashes.join(":");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Missing document remediation tests failed.");
  process.exitCode = 1;
});
