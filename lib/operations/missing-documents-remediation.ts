import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  assertLocalOperationsEnvironment,
  assertSafeRelativePath,
  fileExists,
  OperationSafetyError,
  resolveContainedPath,
  sha256File,
  sqliteDatasourceUrl
} from "@/lib/operations/local-safety";
import { withDisposableLocalRestore } from "@/lib/operations/restore";
import { reconcileLocalStorage } from "@/lib/operations/storage-reconciliation";
import { normalizeStoragePath, type StoragePathCategory } from "@/lib/operations/storage-path-repair";

const DEMO_MARKER = "PRESENTATION_DEMO_2026";

export type MissingDocumentClass =
  | "recoverable_exact"
  | "recoverable_candidate"
  | "demo_stale_record"
  | "business_record_missing_file"
  | "orphan_metadata"
  | "manual_file_required"
  | "unresolved";

export type MissingDocumentAction =
  | "restore_existing_file"
  | "normalize_and_relink"
  | "remove_demo_metadata"
  | "hide_broken_demo_link"
  | "manual_reupload_required"
  | "keep_unchanged"
  | "manual_review_required";

export type RemediationConfidence = "high" | "medium" | "low";
export type SearchRootKind = "active_uploads" | "backup_storage" | "documented_legacy_storage" | "presentation_fixture";

export type SafeSearchRoot = {
  kind: SearchRootKind;
  root: string;
};

export type MissingDocumentRecord = {
  id: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  documentType: string;
  notes: string | null;
  aiExtractedSummary: string | null;
  isActive: boolean;
  uploadedAt: Date;
  leadId: string | null;
  clientId: string | null;
  caseId: string | null;
  lead?: { id: string; internalNote: string | null; sourcePath: string | null } | null;
  client?: { id: string; notes: string | null } | null;
  clientCase?: { id: string; description: string; notes: string | null; leadId: string | null; clientId: string } | null;
  auditEvents?: number;
};

export type MissingDocumentEntry = {
  documentId: string;
  recordId: string;
  class: MissingDocumentClass;
  action: MissingDocumentAction;
  confidence: RemediationConfidence;
  pathCategory: StoragePathCategory;
  expectedExtension: string;
  metadataSize: number | null;
  linkedClient: boolean;
  linkedCase: boolean;
  linkedLead: boolean;
  demoRelated: boolean;
  candidateCount: number;
  exactCandidateCount: number;
  auditEvents: number;
  physicalFileRequired: boolean;
  metadataChangeRequired: boolean;
  fileOperationRequired: boolean;
  activeApplyEligible: boolean;
  rollbackMethod: "restore_verified_backup" | "delete_restored_file_and_revert_metadata" | "no_active_change";
  normalizedStorageKey: string | null;
  normalizedFileUrl: string | null;
  exactCandidate: PhysicalCandidate | null;
};

export type MissingDocumentRemediationPlan = {
  formatVersion: "1";
  planId: string;
  createdAt: string;
  entries: MissingDocumentEntry[];
  summary: {
    totalDocuments: number;
    missingDocuments: number;
    recoverableExact: number;
    recoverableCandidate: number;
    demoStaleRecord: number;
    businessRecordMissingFile: number;
    orphanMetadata: number;
    manualFileRequired: number;
    unresolved: number;
    userApprovalEligible: number;
    automaticApplyEligible: number;
    activeApplyPerformed: false;
  };
  allowedSearchRootKinds: SearchRootKind[];
  writesPerformed: false;
};

type PhysicalCandidate = {
  rootKind: SearchRootKind;
  relativeKey: string;
  size: number;
  checksum: string;
};

export async function loadMissingDocumentRecords(database: PrismaClient): Promise<MissingDocumentRecord[]> {
  const documents = await database.document.findMany({
    select: {
      id: true,
      fileName: true,
      fileUrl: true,
      mimeType: true,
      size: true,
      documentType: true,
      notes: true,
      aiExtractedSummary: true,
      isActive: true,
      uploadedAt: true,
      leadId: true,
      clientId: true,
      caseId: true,
      lead: { select: { id: true, internalNote: true, sourcePath: true } },
      client: { select: { id: true, notes: true } },
      clientCase: { select: { id: true, description: true, notes: true, leadId: true, clientId: true } }
    }
  });
  const auditCounts = await loadDocumentAuditCounts(database, documents.map((document) => document.id));
  return documents.map((document) => ({ ...document, auditEvents: auditCounts.get(document.id) ?? 0 }));
}

export async function createMissingDocumentsRemediationPlan(input: {
  storageRoot: string;
  documents: MissingDocumentRecord[];
  searchRoots: SafeSearchRoot[];
  now?: Date;
}): Promise<MissingDocumentRemediationPlan> {
  const roots = await uniqueExistingSearchRoots(input.searchRoots);
  if (!roots.length) throw new OperationSafetyError("missing_document_search_roots_unavailable");
  const candidates = await scanAllowedSearchRoots(roots);
  const entries: MissingDocumentEntry[] = [];

  for (const document of input.documents) {
    const normalized = normalizeStoragePath(document.fileUrl);
    const expectedExtension = expectedExtensionFor(document, normalized.storageKey);
    const physicalInActiveRoot = normalized.storageKey
      ? await regularContainedFileExists(input.storageRoot, normalized.storageKey)
      : false;
    if (normalized.storageKey && physicalInActiveRoot && document.fileUrl === normalized.fileUrl) continue;

    const exactCandidates = normalized.storageKey
      ? candidates.filter((candidate) =>
        candidate.relativeKey === normalized.storageKey &&
        extensionMatches(expectedExtension, candidate.relativeKey) &&
        sizeMatches(document.size, candidate.size)
      )
      : [];
    const weakCandidates = normalized.storageKey
      ? candidates.filter((candidate) =>
        candidate.relativeKey !== normalized.storageKey &&
        extensionMatches(expectedExtension, candidate.relativeKey) &&
        sizeMatches(document.size, candidate.size)
      )
      : [];
    const demoRelated = isDemoRelated(document);
    const linkedClient = Boolean(document.clientId || document.client);
    const linkedCase = Boolean(document.caseId || document.clientCase);
    const linkedLead = Boolean(document.leadId || document.lead);
    const relationCount = [linkedClient, linkedCase, linkedLead].filter(Boolean).length;
    const candidateCount = exactCandidates.length + weakCandidates.length;
    const classification = classifyMissingDocument({
      normalized,
      exactCandidates,
      weakCandidates,
      demoRelated,
      relationCount
    });
    const action = actionFor(classification, document.fileUrl, normalized.fileUrl);
    const confidence = confidenceFor(classification, exactCandidates.length, demoRelated);
    entries.push({
      documentId: document.id,
      recordId: safeReference(document.id),
      class: classification,
      action,
      confidence,
      pathCategory: normalized.category,
      expectedExtension,
      metadataSize: Number.isFinite(document.size) ? document.size : null,
      linkedClient,
      linkedCase,
      linkedLead,
      demoRelated,
      candidateCount,
      exactCandidateCount: exactCandidates.length,
      auditEvents: document.auditEvents ?? 0,
      physicalFileRequired: ["recoverable_exact", "recoverable_candidate", "business_record_missing_file", "manual_file_required"].includes(classification),
      metadataChangeRequired: ["recoverable_exact", "demo_stale_record"].includes(classification),
      fileOperationRequired: classification === "recoverable_exact",
      activeApplyEligible: false,
      rollbackMethod: classification === "recoverable_exact" ? "delete_restored_file_and_revert_metadata" : "no_active_change",
      normalizedStorageKey: normalized.storageKey,
      normalizedFileUrl: normalized.fileUrl,
      exactCandidate: exactCandidates.length === 1 ? exactCandidates[0] : null
    });
  }

  entries.sort((a, b) => a.recordId.localeCompare(b.recordId));
  const digest = entries.map((entry) => [
    entry.documentId,
    entry.class,
    entry.action,
    entry.candidateCount,
    entry.normalizedStorageKey
  ].join(":"));
  return {
    formatVersion: "1",
    planId: createHash("sha256").update(JSON.stringify(digest)).digest("hex").slice(0, 20),
    createdAt: (input.now ?? new Date()).toISOString(),
    entries,
    summary: summarize(input.documents.length, entries),
    allowedSearchRootKinds: [...new Set(roots.map((root) => root.kind))].sort(),
    writesPerformed: false
  };
}

export async function rehearseMissingDocumentRemediation(input: {
  backupDir: string;
  activeDatabasePath: string;
  activeStorageRoot: string;
  operationStateRoot?: string;
  enforceEnvironment?: boolean;
}) {
  if (input.enforceEnvironment !== false) assertLocalOperationsEnvironment();
  const activeDatabaseChecksumBefore = await sha256File(input.activeDatabasePath);
  const activeStorageChecksumBefore = await storageTreeChecksum(input.activeStorageRoot);
  const disposable = await withDisposableLocalRestore({ backupDir: input.backupDir, enforceEnvironment: input.enforceEnvironment }, async (context) => {
    const database = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(context.databasePath) } } });
    try {
      const beforeDocuments = await loadMissingDocumentRecords(database);
      const beforePlan = await createMissingDocumentsRemediationPlan({
        storageRoot: context.storageRoot,
        documents: beforeDocuments,
        searchRoots: [
          { kind: "backup_storage", root: context.storageRoot },
          { kind: "active_uploads", root: input.activeStorageRoot }
        ]
      });
      const healthyBefore = new Set(beforeDocuments.filter((document) =>
        !beforePlan.entries.some((entry) => entry.documentId === document.id)
      ).map((document) => document.id));
      const exactRecoveries = beforePlan.entries.filter((entry) =>
        entry.class === "recoverable_exact" &&
        entry.confidence === "high" &&
        entry.exactCandidate &&
        entry.normalizedStorageKey &&
        entry.normalizedFileUrl
      );
      const demoDeletes = beforePlan.entries.filter((entry) =>
        entry.class === "demo_stale_record" &&
        entry.confidence === "high" &&
        entry.action === "remove_demo_metadata"
      );
      if (exactRecoveries.length + demoDeletes.length > 25) throw new OperationSafetyError("missing_document_rehearsal_limit_exceeded");

      for (const entry of exactRecoveries) {
        const source = resolveContainedPath(rootForKind(entry.exactCandidate!.rootKind, context.storageRoot, input.activeStorageRoot), entry.exactCandidate!.relativeKey);
        const target = resolveContainedPath(context.storageRoot, entry.normalizedStorageKey!);
        await mkdir(path.dirname(target), { recursive: true });
        await copyFile(source, target);
        if (await sha256File(source) !== await sha256File(target)) throw new OperationSafetyError("missing_document_copy_checksum_mismatch");
      }

      await database.$transaction(async (tx) => {
        for (const entry of exactRecoveries) {
          await tx.document.update({ where: { id: entry.documentId }, data: { fileUrl: entry.normalizedFileUrl! } });
        }
        if (demoDeletes.length) {
          await tx.document.deleteMany({ where: { id: { in: demoDeletes.map((entry) => entry.documentId) } } });
        }
      });

      const afterDocuments = await loadMissingDocumentRecords(database);
      const afterPlan = await createMissingDocumentsRemediationPlan({
        storageRoot: context.storageRoot,
        documents: afterDocuments,
        searchRoots: [
          { kind: "backup_storage", root: context.storageRoot },
          { kind: "active_uploads", root: input.activeStorageRoot }
        ]
      });
      const reconciliation = await reconcileLocalStorage({ storageRoot: context.storageRoot, documents: afterDocuments });
      const healthyAfter = new Set(afterDocuments.filter((document) =>
        !afterPlan.entries.some((entry) => entry.documentId === document.id)
      ).map((document) => document.id));
      for (const id of healthyBefore) {
        if (!healthyAfter.has(id)) throw new OperationSafetyError("missing_document_rehearsal_changed_healthy_record");
      }
      if (afterPlan.summary.recoverableCandidate > beforePlan.summary.recoverableCandidate) throw new OperationSafetyError("missing_document_rehearsal_created_ambiguous_candidate");

      return {
        planId: beforePlan.planId,
        beforeMissing: beforePlan.summary.missingDocuments,
        afterMissing: afterPlan.summary.missingDocuments,
        removedDemoMetadata: demoDeletes.length,
        restoredFiles: exactRecoveries.length,
        updatedMetadata: exactRecoveries.length,
        changedRecords: demoDeletes.length + exactRecoveries.length,
        beforeReconciliationIssues: beforePlan.summary.missingDocuments,
        afterReconciliationIssues: reconciliation.issueCount,
        duplicateStorageKeys: reconciliation.counts.duplicate_storage_key ?? 0,
        unsafePaths: (reconciliation.counts.unsafe_metadata_path ?? 0) + (reconciliation.counts.unsafe_physical_path ?? 0),
        healthyRecordsPreserved: true,
        activeApplyPerformed: false
      };
    } finally {
      await database.$disconnect();
    }
  });

  const activeDatabaseChecksumAfter = await sha256File(input.activeDatabasePath);
  const activeStorageChecksumAfter = await storageTreeChecksum(input.activeStorageRoot);
  if (activeDatabaseChecksumAfter !== activeDatabaseChecksumBefore) throw new OperationSafetyError("active_database_changed");
  if (activeStorageChecksumAfter !== activeStorageChecksumBefore) throw new OperationSafetyError("active_storage_changed");
  const state = {
    formatVersion: "1",
    status: "success",
    completedAt: new Date().toISOString(),
    backupId: disposable.backupId,
    tempCleaned: disposable.tempCleaned,
    activeDatabaseUnchanged: true,
    activeStorageUnchanged: true,
    ...disposable.result
  };
  if (input.operationStateRoot) await writeMissingDocumentState(input.operationStateRoot, "last-missing-documents-rehearsal.json", state);
  return state;
}

export function publicMissingDocumentRemediationPlan(plan: MissingDocumentRemediationPlan) {
  return {
    formatVersion: plan.formatVersion,
    planId: plan.planId,
    createdAt: plan.createdAt,
    summary: plan.summary,
    allowedSearchRootKinds: plan.allowedSearchRootKinds,
    records: plan.entries.map((entry) => ({
      recordId: entry.recordId,
      class: entry.class,
      action: entry.action,
      confidence: entry.confidence,
      pathCategory: entry.pathCategory,
      expectedExtension: entry.expectedExtension,
      metadataSize: entry.metadataSize,
      linkedClient: entry.linkedClient,
      linkedCase: entry.linkedCase,
      linkedLead: entry.linkedLead,
      demoRelated: entry.demoRelated,
      candidateCount: entry.candidateCount,
      exactCandidateCount: entry.exactCandidateCount,
      auditEvents: entry.auditEvents,
      physicalFileRequired: entry.physicalFileRequired,
      metadataChangeRequired: entry.metadataChangeRequired,
      fileOperationRequired: entry.fileOperationRequired,
      rollbackMethod: entry.rollbackMethod,
      activeApplyEligible: entry.activeApplyEligible
    })),
    activeDatabaseWrites: false,
    activeStorageWrites: false
  };
}

export async function writeMissingDocumentRemediationPlanState(operationStateRoot: string, plan: MissingDocumentRemediationPlan) {
  await writeMissingDocumentState(operationStateRoot, "last-missing-documents-plan.json", publicMissingDocumentRemediationPlan(plan));
}

export async function readMissingDocumentRemediationState(operationStateRoot: string, fileName: "last-missing-documents-plan.json" | "last-missing-documents-rehearsal.json") {
  const target = resolveContainedPath(operationStateRoot, fileName);
  if (!(await fileExists(target))) return null;
  try {
    const parsed = JSON.parse(await readFile(target, "utf8")) as Record<string, unknown>;
    return parsed.formatVersion === "1" ? parsed : null;
  } catch {
    return null;
  }
}

export async function defaultMissingDocumentSearchRoots(input: {
  storageRoot: string;
  backupDir?: string | null;
}): Promise<SafeSearchRoot[]> {
  const roots: SafeSearchRoot[] = [{ kind: "active_uploads", root: input.storageRoot }];
  if (input.backupDir) roots.push({ kind: "backup_storage", root: resolveContainedPath(input.backupDir, "storage") });
  return uniqueExistingSearchRoots(roots);
}

export function assertActiveMissingDocumentApplyDisabled() {
  throw new OperationSafetyError("active_missing_document_apply_disabled");
}

async function loadDocumentAuditCounts(database: PrismaClient, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows = await database.auditLog.groupBy({
    by: ["entityId"],
    where: { entityType: "Document", entityId: { in: ids } },
    _count: { _all: true }
  });
  return new Map(rows.flatMap((row) => row.entityId ? [[row.entityId, row._count._all]] : []));
}

async function uniqueExistingSearchRoots(roots: SafeSearchRoot[]) {
  const result: SafeSearchRoot[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const resolved = path.resolve(root.root);
    if (seen.has(resolved) || !(await fileExists(resolved))) continue;
    const info = await lstat(resolved);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new OperationSafetyError("unsafe_missing_document_search_root");
    seen.add(resolved);
    result.push({ kind: root.kind, root: resolved });
  }
  return result;
}

async function scanAllowedSearchRoots(roots: SafeSearchRoot[]) {
  const files: PhysicalCandidate[] = [];
  for (const root of roots) await walkCandidates(root, root.root, root.root, files);
  return files;
}

async function walkCandidates(root: SafeSearchRoot, rootPath: string, current: string, output: PhysicalCandidate[]) {
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    const target = path.join(current, entry.name);
    const relative = path.relative(rootPath, target).split(path.sep).join("/");
    if (entry.isSymbolicLink()) throw new OperationSafetyError("missing_document_symlink_rejected");
    if (entry.isDirectory()) {
      await walkCandidates(root, rootPath, target, output);
      continue;
    }
    if (!entry.isFile()) continue;
    const safeRelative = assertSafeRelativePath(relative);
    const info = await stat(target);
    output.push({
      rootKind: root.kind,
      relativeKey: safeRelative,
      size: info.size,
      checksum: await sha256File(target)
    });
  }
}

function classifyMissingDocument(input: {
  normalized: ReturnType<typeof normalizeStoragePath>;
  exactCandidates: PhysicalCandidate[];
  weakCandidates: PhysicalCandidate[];
  demoRelated: boolean;
  relationCount: number;
}): MissingDocumentClass {
  if (!input.normalized.storageKey) return "unresolved";
  if (input.exactCandidates.length === 1 && input.weakCandidates.length === 0) return "recoverable_exact";
  if (input.exactCandidates.length > 1 || input.weakCandidates.length) return "recoverable_candidate";
  if (input.demoRelated) return "demo_stale_record";
  if (input.relationCount > 0) return "business_record_missing_file";
  return "orphan_metadata";
}

function actionFor(classification: MissingDocumentClass, fileUrl: string, normalizedFileUrl: string | null): MissingDocumentAction {
  if (classification === "recoverable_exact") return fileUrl === normalizedFileUrl ? "restore_existing_file" : "normalize_and_relink";
  if (classification === "demo_stale_record") return "remove_demo_metadata";
  if (classification === "business_record_missing_file" || classification === "manual_file_required") return "manual_reupload_required";
  if (classification === "orphan_metadata" || classification === "recoverable_candidate" || classification === "unresolved") return "manual_review_required";
  return "keep_unchanged";
}

function confidenceFor(classification: MissingDocumentClass, exactCandidateCount: number, demoRelated: boolean): RemediationConfidence {
  if (classification === "recoverable_exact" && exactCandidateCount === 1) return "high";
  if (classification === "demo_stale_record" && demoRelated) return "high";
  if (classification === "recoverable_candidate" || classification === "orphan_metadata") return "medium";
  return "low";
}

function summarize(totalDocuments: number, entries: MissingDocumentEntry[]): MissingDocumentRemediationPlan["summary"] {
  const count = (value: MissingDocumentClass) => entries.filter((entry) => entry.class === value).length;
  return {
    totalDocuments,
    missingDocuments: entries.length,
    recoverableExact: count("recoverable_exact"),
    recoverableCandidate: count("recoverable_candidate"),
    demoStaleRecord: count("demo_stale_record"),
    businessRecordMissingFile: count("business_record_missing_file"),
    orphanMetadata: count("orphan_metadata"),
    manualFileRequired: count("manual_file_required"),
    unresolved: count("unresolved"),
    userApprovalEligible: entries.filter((entry) => entry.class === "demo_stale_record" && entry.confidence === "high").length,
    automaticApplyEligible: entries.filter((entry) => entry.class === "recoverable_exact" && entry.confidence === "high").length,
    activeApplyPerformed: false
  };
}

function isDemoRelated(document: MissingDocumentRecord) {
  const values = [
    document.id,
    document.fileUrl,
    document.notes,
    document.aiExtractedSummary,
    document.lead?.id,
    document.lead?.internalNote,
    document.lead?.sourcePath,
    document.client?.id,
    document.client?.notes,
    document.clientCase?.id,
    document.clientCase?.description,
    document.clientCase?.notes
  ];
  return values.some((value) => typeof value === "string" && (value.includes(DEMO_MARKER) || value.startsWith("presentation-demo-")));
}

function expectedExtensionFor(document: MissingDocumentRecord, storageKey: string | null) {
  const extension = path.posix.extname(storageKey ?? document.fileName.replaceAll("\\", "/")).toLowerCase();
  if (extension) return extension.slice(0, 16);
  const byMime: Record<string, string> = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx"
  };
  return byMime[document.mimeType] ?? "unknown";
}

function extensionMatches(expected: string, key: string) {
  return expected === "unknown" || path.posix.extname(key).toLowerCase() === expected;
}

function sizeMatches(expected: number, actual: number) {
  return !Number.isFinite(expected) || expected <= 0 || expected === actual;
}

async function regularContainedFileExists(storageRoot: string, storageKey: string) {
  const target = resolveContainedPath(storageRoot, storageKey);
  if (!(await fileExists(target))) return false;
  const info = await lstat(target);
  return info.isFile() && !info.isSymbolicLink();
}

function rootForKind(kind: SearchRootKind, backupStorageRoot: string, activeStorageRoot: string) {
  return kind === "active_uploads" ? activeStorageRoot : backupStorageRoot;
}

async function storageTreeChecksum(rootInput: string) {
  const root = path.resolve(rootInput);
  if (!(await fileExists(root))) return createHash("sha256").update("empty").digest("hex");
  const files: string[] = [];
  await walkStorage(root, root, files);
  const digest = createHash("sha256");
  for (const relative of files.sort()) {
    digest.update(relative);
    digest.update(await sha256File(resolveContainedPath(root, relative)));
  }
  return digest.digest("hex");
}

async function walkStorage(root: string, current: string, output: string[]) {
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new OperationSafetyError("symlink_rejected");
    const target = path.join(current, entry.name);
    if (entry.isDirectory()) await walkStorage(root, target, output);
    else if (entry.isFile()) {
      await stat(target);
      output.push(assertSafeRelativePath(path.relative(root, target).split(path.sep).join("/")));
    }
  }
}

function safeReference(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

async function writeMissingDocumentState(operationStateRoot: string, fileName: string, value: unknown) {
  await mkdir(operationStateRoot, { recursive: true });
  const target = resolveContainedPath(operationStateRoot, fileName);
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
