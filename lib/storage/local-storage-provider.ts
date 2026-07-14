import "server-only";

import { mkdir, rm, writeFile } from "node:fs/promises";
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
  }
};
