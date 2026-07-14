import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertLocalOperationsEnvironment, assertSafeRelativePath, fileExists, OperationSafetyError, resolveContainedPath, sha256File, sqliteDatasourceUrl } from "@/lib/operations/local-safety";
import { reconcileLocalStorage, type ReconciliationDocument } from "@/lib/operations/storage-reconciliation";
import { withDisposableLocalRestore } from "@/lib/operations/restore";

export type StoragePathCategory =
  | "current_upload_url"
  | "relative_key"
  | "leading_slash_relative"
  | "backslash"
  | "repeated_slash"
  | "dot_segment"
  | "absolute_windows"
  | "unc_path"
  | "url"
  | "path_traversal"
  | "control_character"
  | "too_long"
  | "empty";

export type RepairConfidence = "safe" | "manual_review" | "unrepairable";
export type RepairAction = "update_metadata" | "keep" | "manual_review" | "missing_file" | "reject";

export type StoragePathRepairEntry = {
  documentId: string;
  recordId: string;
  category: StoragePathCategory;
  normalizedStorageKey: string | null;
  normalizedFileUrl: string | null;
  maskedPath: string;
  physicalFileExists: boolean;
  confidence: RepairConfidence;
  collision: boolean;
  action: RepairAction;
  healthy: boolean;
};

export type StoragePathRepairPlan = {
  formatVersion: "1";
  planId: string;
  createdAt: string;
  entries: StoragePathRepairEntry[];
  summary: {
    total: number;
    healthy: number;
    problematic: number;
    physicalPresent: number;
    physicalMissing: number;
    duplicateRecords: number;
    rootEscapeRisk: number;
    safe: number;
    manualReview: number;
    unrepairable: number;
    applicableUpdates: number;
    categories: Record<string, number>;
  };
  writesPerformed: false;
};

export function normalizeStoragePath(value: string) {
  const category = classifyPath(value);
  if (["absolute_windows", "unc_path", "url", "path_traversal", "control_character", "too_long", "empty"].includes(category)) {
    return { category, storageKey: null, fileUrl: null };
  }
  const slashNormalized = value.replaceAll("\\", "/").replace(/\/{2,}/g, "/");
  const segments = slashNormalized.split("/").filter((segment) => segment && segment !== ".");
  if (segments[0]?.toLowerCase() === "uploads") segments.shift();
  try {
    const storageKey = assertSafeRelativePath(segments.join("/"));
    return { category, storageKey, fileUrl: `/uploads/${storageKey}` };
  } catch {
    return { category: "path_traversal" as const, storageKey: null, fileUrl: null };
  }
}

export async function createStoragePathRepairPlan(input: {
  storageRoot: string;
  documents: ReconciliationDocument[];
  now?: Date;
}): Promise<StoragePathRepairPlan> {
  const preliminary = await Promise.all(input.documents.map(async (document): Promise<StoragePathRepairEntry> => {
    const normalized = normalizeStoragePath(document.fileUrl);
    const physicalFileExists = normalized.storageKey ? await regularContainedFileExists(input.storageRoot, normalized.storageKey) : false;
    const invalid = !normalized.storageKey;
    const healthy = !invalid && physicalFileExists && document.fileUrl === normalized.fileUrl;
    const confidence: RepairConfidence = invalid ? "unrepairable" : physicalFileExists ? "safe" : "manual_review";
    const action: RepairAction = invalid ? "reject" : !physicalFileExists ? "missing_file" : healthy ? "keep" : "update_metadata";
    return {
      documentId: document.id,
      recordId: safeReference(document.id),
      category: normalized.category,
      normalizedStorageKey: normalized.storageKey,
      normalizedFileUrl: normalized.fileUrl,
      maskedPath: maskedPath(normalized.storageKey, document.fileUrl),
      physicalFileExists,
      confidence,
      collision: false,
      action,
      healthy
    };
  }));

  const keyCounts = new Map<string, number>();
  for (const entry of preliminary) {
    if (entry.normalizedStorageKey) keyCounts.set(entry.normalizedStorageKey, (keyCounts.get(entry.normalizedStorageKey) ?? 0) + 1);
  }
  for (const entry of preliminary) {
    if (entry.normalizedStorageKey && (keyCounts.get(entry.normalizedStorageKey) ?? 0) > 1) {
      entry.collision = true;
      entry.confidence = "manual_review";
      entry.action = "manual_review";
      entry.healthy = false;
    }
  }
  preliminary.sort((a, b) => a.recordId.localeCompare(b.recordId));
  const categories = preliminary.reduce<Record<string, number>>((result, entry) => {
    result[entry.category] = (result[entry.category] ?? 0) + 1;
    return result;
  }, {});
  const digest = preliminary.map((entry) => [entry.documentId, entry.normalizedStorageKey, entry.category, entry.action].join(":"));
  return {
    formatVersion: "1",
    planId: createHash("sha256").update(JSON.stringify(digest)).digest("hex").slice(0, 20),
    createdAt: (input.now ?? new Date()).toISOString(),
    entries: preliminary,
    summary: {
      total: preliminary.length,
      healthy: preliminary.filter((entry) => entry.healthy).length,
      problematic: preliminary.filter((entry) => !entry.healthy).length,
      physicalPresent: preliminary.filter((entry) => entry.physicalFileExists).length,
      physicalMissing: preliminary.filter((entry) => !entry.physicalFileExists).length,
      duplicateRecords: preliminary.filter((entry) => entry.collision).length,
      rootEscapeRisk: preliminary.filter((entry) => ["absolute_windows", "unc_path", "url", "path_traversal"].includes(entry.category)).length,
      safe: preliminary.filter((entry) => entry.confidence === "safe").length,
      manualReview: preliminary.filter((entry) => entry.confidence === "manual_review").length,
      unrepairable: preliminary.filter((entry) => entry.confidence === "unrepairable").length,
      applicableUpdates: preliminary.filter((entry) => entry.confidence === "safe" && entry.action === "update_metadata").length,
      categories
    },
    writesPerformed: false
  };
}

export async function rehearseStoragePathRepair(input: {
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
      const documents = await database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
      const beforePlan = await createStoragePathRepairPlan({ storageRoot: context.storageRoot, documents });
      const updates = beforePlan.entries.filter((entry) => entry.confidence === "safe" && entry.action === "update_metadata" && entry.normalizedFileUrl);
      if (updates.length > 25) throw new OperationSafetyError("repair_update_limit_exceeded");
      await database.$transaction(async (tx) => {
        for (const entry of updates) {
          await tx.$executeRawUnsafe('UPDATE "Document" SET "fileUrl" = ? WHERE "id" = ?', entry.normalizedFileUrl, entry.documentId);
        }
      });
      const afterDocuments = await database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
      const afterPlan = await createStoragePathRepairPlan({ storageRoot: context.storageRoot, documents: afterDocuments });
      const reconciliation = await reconcileLocalStorage({ storageRoot: context.storageRoot, documents: afterDocuments });
      if (afterPlan.summary.duplicateRecords > beforePlan.summary.duplicateRecords) throw new OperationSafetyError("repair_created_duplicate");
      if (afterPlan.summary.rootEscapeRisk > beforePlan.summary.rootEscapeRisk) throw new OperationSafetyError("repair_created_path_risk");
      return {
        planId: beforePlan.planId,
        total: beforePlan.summary.total,
        healthy: beforePlan.summary.healthy,
        physicalPresent: beforePlan.summary.physicalPresent,
        beforeProblematic: beforePlan.summary.problematic,
        afterProblematic: afterPlan.summary.problematic,
        updated: updates.length,
        safe: afterPlan.summary.safe,
        manualReview: afterPlan.summary.manualReview,
        unrepairable: afterPlan.summary.unrepairable,
        physicalMissing: afterPlan.summary.physicalMissing,
        duplicateRecords: afterPlan.summary.duplicateRecords,
        rootEscapeRisk: afterPlan.summary.rootEscapeRisk,
        applicableUpdates: afterPlan.summary.applicableUpdates,
        reconciliationIssues: reconciliation.issueCount,
        newErrors: Math.max(0, afterPlan.summary.problematic - beforePlan.summary.problematic)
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
    activeApplyPerformed: false,
    ...disposable.result
  };
  if (input.operationStateRoot) await writeRepairState(input.operationStateRoot, "last-storage-path-repair-rehearsal.json", state);
  return state;
}

export function publicStoragePathRepairPlan(plan: StoragePathRepairPlan) {
  return {
    formatVersion: plan.formatVersion,
    planId: plan.planId,
    createdAt: plan.createdAt,
    summary: plan.summary,
    records: plan.entries.map((entry) => ({
      recordId: entry.recordId,
      category: entry.category,
      maskedPath: entry.maskedPath,
      physicalFileExists: entry.physicalFileExists,
      confidence: entry.confidence,
      collision: entry.collision,
      action: entry.action
    })),
    activeDatabaseWrites: false,
    fileOperations: false
  };
}

export async function writeStoragePathRepairPlanState(operationStateRoot: string, plan: StoragePathRepairPlan) {
  await writeRepairState(operationStateRoot, "last-storage-path-repair-plan.json", publicStoragePathRepairPlan(plan));
}

export async function readStoragePathRepairState(operationStateRoot: string, fileName: "last-storage-path-repair-plan.json" | "last-storage-path-repair-rehearsal.json") {
  const target = resolveContainedPath(operationStateRoot, fileName);
  if (!(await fileExists(target))) return null;
  try {
    const parsed = JSON.parse(await readFile(target, "utf8")) as Record<string, unknown>;
    return parsed.formatVersion === "1" ? parsed : null;
  } catch {
    return null;
  }
}

export function assertActiveStoragePathRepairDisabled() {
  throw new OperationSafetyError("active_storage_path_repair_disabled");
}

async function regularContainedFileExists(storageRoot: string, storageKey: string) {
  const target = resolveContainedPath(storageRoot, storageKey);
  if (!(await fileExists(target))) return false;
  const info = await lstat(target);
  return info.isFile() && !info.isSymbolicLink();
}

function classifyPath(value: string): StoragePathCategory {
  if (!value) return "empty";
  if (value.length > 500) return "too_long";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "control_character";
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)) return "url";
  if (value.startsWith("\\\\") || value.startsWith("//")) return "unc_path";
  if (/^[A-Za-z]:[\\/]/.test(value)) return "absolute_windows";
  const slashNormalized = value.replaceAll("\\", "/");
  if (slashNormalized.split("/").includes("..")) return "path_traversal";
  if (value.includes("\\")) return "backslash";
  if (/\/{2,}/.test(value)) return "repeated_slash";
  if (slashNormalized.split("/").includes(".")) return "dot_segment";
  if (value.startsWith("/uploads/")) return "current_upload_url";
  if (value.startsWith("/")) return "leading_slash_relative";
  return "relative_key";
}

function maskedPath(storageKey: string | null, original: string) {
  const extension = path.posix.extname((storageKey ?? original).replaceAll("\\", "/")).slice(0, 12).toLowerCase() || "none";
  const segmentCount = (storageKey ?? original).split(/[\\/]+/).filter(Boolean).length;
  return `${segmentCount}-segment:${extension}`;
}

function safeReference(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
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

async function writeRepairState(operationStateRoot: string, fileName: string, value: unknown) {
  await mkdir(operationStateRoot, { recursive: true });
  const target = resolveContainedPath(operationStateRoot, fileName);
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}
