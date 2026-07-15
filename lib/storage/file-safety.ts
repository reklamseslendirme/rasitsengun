import { randomUUID } from "node:crypto";
import path from "node:path";
import { allowedMimeTypes } from "@/lib/validations/document";

const configuredMaxSizeMb = Number(process.env.MAX_UPLOAD_SIZE_MB ?? 10);
const maxSizeMb = Number.isFinite(configuredMaxSizeMb) && configuredMaxSizeMb > 0 ? configuredMaxSizeMb : 10;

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

export async function validateUploadFile(file: File) {
  if (!allowedMimeTypes.includes(file.type)) {
    throw new Error("Desteklenmeyen dosya turu.");
  }

  if (file.size <= 0) {
    throw new Error("Bos dosya yuklenemez.");
  }

  if (file.size > maxSizeMb * 1024 * 1024) {
    throw new Error("Dosya boyutu izin verilen siniri asiyor.");
  }

  const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!matchesMimeSignature(file.type, signature)) {
    throw new Error("Dosya icerigi bildirilen turle uyusmuyor.");
  }
}

export function buildStorageObjectName(file: File, folder = "documents", keyPrefix?: string): StorageObjectName {
  const safeFolder = sanitizeFolder(folder);
  const safePrefix = keyPrefix ? sanitizeKeyPrefix(keyPrefix) : "";
  const storedName = `${randomUUID()}${extensionForFile(file)}`;
  const key = [safePrefix, safeFolder, storedName].filter(Boolean).join("/");

  return {
    displayName: sanitizeDisplayFileName(file.name),
    storedName,
    folder: [safePrefix, safeFolder].filter(Boolean).join("/"),
    key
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

export function assertStorageKey(storageKey: string) {
  if (!/^(?:[a-z0-9-]+\/)+[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(pdf|jpg|png|doc|docx)$/i.test(storageKey)) {
    throw new Error("Gecersiz storage anahtari.");
  }
}

export function safeContentDisposition(fileName: string) {
  const normalized = fileName.normalize("NFKC").replace(/[\r\n"\\/]/g, "-").trim() || "document";
  const ascii = normalized.replace(/[^\x20-\x7E]/g, "_").slice(0, 120) || "document";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(normalized.slice(0, 180))}`;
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

function sanitizeKeyPrefix(prefix: string) {
  const clean = prefix.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean || clean.includes("..") || /[\u0000-\u001f\u007f]/.test(clean)) throw new Error("Gecersiz storage prefix'i.");
  const segments = clean.split("/");
  if (segments.some((segment) => !/^[a-z0-9-]+$/i.test(segment))) throw new Error("Gecersiz storage prefix'i.");
  return segments.map((segment) => segment.toLowerCase()).join("/");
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

function matchesMimeSignature(mimeType: string, bytes: Uint8Array) {
  if (mimeType === "application/pdf") return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  if (mimeType === "image/jpeg") return startsWith(bytes, [0xff, 0xd8, 0xff]);
  if (mimeType === "image/png") return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mimeType === "application/msword") return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]) || startsWith(bytes, [0x50, 0x4b, 0x07, 0x08]);
  }
  return false;
}

function startsWith(bytes: Uint8Array, expected: number[]) {
  return expected.every((value, index) => bytes[index] === value);
}
