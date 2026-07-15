import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertPathInside, assertStorageKey } from "@/lib/storage/file-safety";
import { storageProvider } from "@/lib/storage/provider";

export async function readStoredDocument(fileUrl: string) {
  if (fileUrl.startsWith("/uploads/")) {
    const uploadRoot = path.join(process.cwd(), "public", "uploads");
    const relativePath = decodeURIComponent(fileUrl.slice("/uploads/".length));
    const absolutePath = path.join(uploadRoot, relativePath);
    assertPathInside(uploadRoot, absolutePath);
    return new Uint8Array(await readFile(absolutePath));
  }

  if (fileUrl.startsWith("s3://")) {
    const storageKey = storageKeyFromS3Url(fileUrl);
    if (!storageProvider.read) throw new Error("Storage provider does not support private reads.");
    return storageProvider.read(storageKey);
  }

  const url = new URL(fileUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error("Unsupported document location.");
  const response = await fetch(url, { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Document storage is unavailable.");
  return new Uint8Array(await response.arrayBuffer());
}

function storageKeyFromS3Url(fileUrl: string) {
  const url = new URL(fileUrl);
  const key = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  assertStorageKey(key);
  return key;
}
