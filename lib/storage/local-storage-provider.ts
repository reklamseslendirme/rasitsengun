import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { StorageProvider } from "@/lib/storage/types";
import { assertLocalUploadAllowed } from "@/lib/storage/production-guard";
import { allowedMimeTypes } from "@/lib/validations/document";

const maxSizeMb = Number(process.env.MAX_UPLOAD_SIZE_MB ?? 10);

export const localStorageProvider: StorageProvider = {
  async upload(file, folder = "documents") {
    assertLocalUploadAllowed();

    if (!allowedMimeTypes.includes(file.type)) {
      throw new Error("Desteklenmeyen dosya türü.");
    }

    if (file.size > maxSizeMb * 1024 * 1024) {
      throw new Error("Dosya boyutu izin verilen sınırı aşıyor.");
    }

    const safeFolder = folder.replace(/[^a-z0-9-]/gi, "-").toLowerCase();
    const extension = path.extname(file.name);
    const storedName = `${randomUUID()}${extension}`;
    const relativePath = path.join("uploads", safeFolder, storedName);
    const absolutePath = path.join(process.cwd(), "public", relativePath);

    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, Buffer.from(await file.arrayBuffer()));

    return {
      fileName: file.name,
      fileUrl: `/${relativePath.replaceAll("\\", "/")}`,
      mimeType: file.type,
      size: file.size
    };
  }
};
