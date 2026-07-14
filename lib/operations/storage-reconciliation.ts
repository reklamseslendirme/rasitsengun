import { createHash } from "node:crypto";
import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { assertSafeRelativePath, fileExists, resolveContainedPath } from "@/lib/operations/local-safety";

export type ReconciliationDocument = {
  id: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  isActive: boolean;
};

export type ReconciliationIssueType =
  | "metadata_missing_file"
  | "physical_orphan"
  | "size_mismatch"
  | "mime_extension_mismatch"
  | "unsafe_metadata_path"
  | "unsafe_physical_path"
  | "zero_byte_file"
  | "duplicate_storage_key"
  | "inactive_document_file";

export async function reconcileLocalStorage(input: { storageRoot: string; documents: ReconciliationDocument[] }) {
  const issues: Array<{ type: ReconciliationIssueType; reference: string }> = [];
  const metadataByKey = new Map<string, ReconciliationDocument[]>();
  for (const document of input.documents) {
    const key = storageKeyFromUrl(document.fileUrl);
    if (!key) {
      issues.push({ type: "unsafe_metadata_path", reference: reference(document.id) });
      continue;
    }
    const items = metadataByKey.get(key) ?? [];
    items.push(document);
    metadataByKey.set(key, items);
  }

  for (const [key, documents] of metadataByKey) {
    if (documents.length > 1) issues.push({ type: "duplicate_storage_key", reference: reference(key) });
    const physicalPath = resolveContainedPath(input.storageRoot, key);
    if (!(await fileExists(physicalPath))) {
      for (const document of documents) issues.push({ type: "metadata_missing_file", reference: reference(document.id) });
      continue;
    }
    const info = await lstat(physicalPath);
    if (!info.isFile() || info.isSymbolicLink()) {
      issues.push({ type: "unsafe_physical_path", reference: reference(key) });
      continue;
    }
    if (info.size === 0) issues.push({ type: "zero_byte_file", reference: reference(key) });
    for (const document of documents) {
      if (document.size !== info.size) issues.push({ type: "size_mismatch", reference: reference(document.id) });
      if (!extensionMatchesMime(key, document.mimeType)) issues.push({ type: "mime_extension_mismatch", reference: reference(document.id) });
      if (!document.isActive) issues.push({ type: "inactive_document_file", reference: reference(document.id) });
    }
  }

  const physicalFiles = await listPhysicalFiles(input.storageRoot, issues);
  for (const key of physicalFiles) {
    if (!metadataByKey.has(key)) issues.push({ type: "physical_orphan", reference: reference(key) });
  }

  const counts = issues.reduce<Record<string, number>>((result, issue) => {
    result[issue.type] = (result[issue.type] ?? 0) + 1;
    return result;
  }, {});
  return {
    metadataCount: input.documents.length,
    physicalFileCount: physicalFiles.length,
    issueCount: issues.length,
    counts,
    issues,
    writesPerformed: false
  };
}

export function storageKeyFromUrl(fileUrl: string) {
  if (!fileUrl.startsWith("/uploads/") || fileUrl.includes("?") || fileUrl.includes("#") || fileUrl.includes("\\")) return null;
  try {
    const decoded = decodeURIComponent(fileUrl.slice("/uploads/".length));
    return assertSafeRelativePath(decoded);
  } catch {
    return null;
  }
}

async function listPhysicalFiles(
  storageRoot: string,
  issues: Array<{ type: ReconciliationIssueType; reference: string }>
) {
  if (!(await fileExists(storageRoot))) return [];
  const rootInfo = await lstat(storageRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    issues.push({ type: "unsafe_physical_path", reference: reference("storage-root") });
    return [];
  }
  const files: string[] = [];
  await walk(storageRoot, storageRoot, files, issues);
  return files.sort();
}

async function walk(
  root: string,
  current: string,
  files: string[],
  issues: Array<{ type: ReconciliationIssueType; reference: string }>
) {
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = path.join(current, entry.name);
    const relative = path.relative(root, absolute).split(path.sep).join("/");
    if (entry.isSymbolicLink()) {
      issues.push({ type: "unsafe_physical_path", reference: reference(relative) });
      continue;
    }
    if (entry.isDirectory()) await walk(root, absolute, files, issues);
    else if (entry.isFile()) {
      await stat(absolute);
      try {
        files.push(assertSafeRelativePath(relative));
      } catch {
        issues.push({ type: "unsafe_physical_path", reference: reference(relative) });
      }
    }
  }
}

function extensionMatchesMime(key: string, mimeType: string) {
  const expected: Record<string, string[]> = {
    "application/pdf": [".pdf"],
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "application/msword": [".doc"],
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"]
  };
  const extensions = expected[mimeType];
  return !extensions || extensions.includes(path.extname(key).toLowerCase());
}

function reference(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}
