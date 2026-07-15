import "server-only";

import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertPathInside, assertStorageKey, buildStorageObjectName, validateUploadFile } from "@/lib/storage/file-safety";
import { assertLocalUploadAllowed } from "@/lib/storage/production-guard";
import type { StorageProvider } from "@/lib/storage/types";

export const localStorageProvider: StorageProvider = {
  async upload(file, folder = "documents") {
    assertLocalUploadAllowed();
    await validateUploadFile(file);

    const objectName = buildStorageObjectName(file, folder);
    const uploadRoot = path.join(process.cwd(), "public", "uploads");
    const absolutePath = path.join(uploadRoot, objectName.folder, objectName.storedName);
    assertPathInside(uploadRoot, absolutePath);

    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, Buffer.from(await file.arrayBuffer()));

    return {
      fileName: objectName.displayName,
      fileUrl: `/uploads/${objectName.key}`,
      storageKey: objectName.key,
      mimeType: file.type,
      size: file.size
    };
  },
  async delete(storageKey) {
    assertLocalUploadAllowed();
    assertStorageKey(storageKey);
    const uploadRoot = path.join(process.cwd(), "public", "uploads");
    const absolutePath = path.join(uploadRoot, storageKey);
    assertPathInside(uploadRoot, absolutePath);
    await rm(absolutePath, { force: true });
  },
  async read(storageKey) {
    assertLocalUploadAllowed();
    assertStorageKey(storageKey);
    const absolutePath = localPath(storageKey);
    return new Uint8Array(await readFile(absolutePath));
  },
  async head(storageKey) {
    assertLocalUploadAllowed();
    assertStorageKey(storageKey);
    const absolutePath = localPath(storageKey);
    const info = await stat(absolutePath);
    return {
      storageKey,
      mimeType: null,
      size: info.size,
      lastModified: info.mtime
    };
  },
  async list(prefix, limit = 100) {
    assertLocalUploadAllowed();
    const safePrefix = prefix.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!safePrefix || safePrefix.includes("..")) throw new Error("Invalid storage inventory prefix.");
    const uploadRoot = path.join(process.cwd(), "public", "uploads");
    const root = path.join(uploadRoot, safePrefix);
    assertPathInside(uploadRoot, root);
    const entries = await listFiles(root, uploadRoot);
    return entries.slice(0, Math.max(1, limit)).map((entry) => ({
      storageKey: entry.key,
      mimeType: null,
      size: entry.size,
      lastModified: entry.lastModified
    }));
  }
};

function localPath(storageKey: string) {
  const uploadRoot = path.join(process.cwd(), "public", "uploads");
  const absolutePath = path.join(uploadRoot, storageKey);
  assertPathInside(uploadRoot, absolutePath);
  return absolutePath;
}

async function listFiles(root: string, uploadRoot: string) {
  const result: Array<{ key: string; size: number; lastModified: Date }> = [];
  async function walk(current: string) {
    try {
      const entries = await readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const absolute = path.join(current, entry.name);
        if (entry.isDirectory()) await walk(absolute);
        if (entry.isFile()) {
          const info = await stat(absolute);
          const key = path.relative(uploadRoot, absolute).split(path.sep).join("/");
          result.push({ key, size: info.size, lastModified: info.mtime });
        }
      }
    } catch {
      return;
    }
  }
  await walk(root);
  return result.sort((a, b) => a.key.localeCompare(b.key));
}
