import "server-only";

import { randomUUID } from "node:crypto";
import path from "node:path";
import { allowedMimeTypes } from "@/lib/validations/document";

const maxSizeMb = Number(process.env.MAX_UPLOAD_SIZE_MB ?? 10);

const extensionsByMimeType: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx"
};

export type StorageObjectName = {
  displayName: string;
  storedName: string;
  folder: string;
  key: string;
};

export function validateUploadFile(file: File) {
  if (!allowedMimeTypes.includes(file.type)) {
    throw new Error("Desteklenmeyen dosya turu.");
  }

  if (file.size > maxSizeMb * 1024 * 1024) {
    throw new Error("Dosya boyutu izin verilen siniri asiyor.");
  }
}

export function buildStorageObjectName(file: File, folder = "documents"): StorageObjectName {
  const safeFolder = sanitizeFolder(folder);
  const storedName = `${randomUUID()}${extensionForFile(file)}`;

  return {
    displayName: sanitizeDisplayFileName(file.name),
    storedName,
    folder: safeFolder,
    key: `${safeFolder}/${storedName}`
  };
}

export function assertPathInside(baseDir: string, targetPath: string) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const relative = path.relative(resolvedBase, resolvedTarget);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Gecersiz dosya yolu.");
  }
}

function sanitizeFolder(folder: string) {
  const safe = folder
    .replace(/[/\\]+/g, "-")
    .replace(/[^a-z0-9-]/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

  return safe || "documents";
}

function sanitizeDisplayFileName(fileName: string) {
  const leafName = fileName.split(/[/\\]/).pop() ?? "document";
  const safeName = leafName
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  return safeName.slice(0, 180) || "document";
}

function extensionForFile(file: File) {
  return extensionsByMimeType[file.type] ?? sanitizeExtension(path.extname(file.name));
}

function sanitizeExtension(extension: string) {
  const safe = extension.toLowerCase().replace(/[^a-z0-9.]/g, "");
  return safe.startsWith(".") && safe.length <= 12 ? safe : "";
}
