import { localStorageProvider } from "@/lib/storage/local-storage-provider";
import type { StorageProvider } from "@/lib/storage/types";

// S3, R2 veya MinIO provider burada aynı arayüzle devreye alınabilir.
export const storageProvider: StorageProvider = localStorageProvider;
