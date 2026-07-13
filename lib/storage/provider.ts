import { getStorageProviderName } from "@/lib/storage/config";
import { localStorageProvider } from "@/lib/storage/local-storage-provider";
import { createS3CompatibleStorageProvider } from "@/lib/storage/s3-compatible-storage-provider";
import type { StorageProvider } from "@/lib/storage/types";

export function createStorageProvider(): StorageProvider {
  const provider = getStorageProviderName();
  if (provider === "LOCAL") return localStorageProvider;
  return createS3CompatibleStorageProvider();
}

export const storageProvider: StorageProvider = createStorageProvider();
