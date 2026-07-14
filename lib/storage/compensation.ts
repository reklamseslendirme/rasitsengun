import type { StorageProvider, StoredFile } from "@/lib/storage/types";

export class StorageCompensationError extends Error {
  constructor(public readonly cleanupFailed: boolean) {
    super("Uploaded file metadata could not be persisted.");
    this.name = "StorageCompensationError";
  }
}

export async function persistUploadedFile<T>(input: {
  provider: StorageProvider;
  file: File;
  folder?: string;
  persist: (stored: StoredFile) => Promise<T>;
  onCleanupFailure?: (stored: StoredFile) => Promise<void>;
}) {
  const stored = await input.provider.upload(input.file, input.folder);
  try {
    return await input.persist(stored);
  } catch {
    let cleanupFailed = false;
    try {
      await input.provider.delete(stored.storageKey);
    } catch {
      cleanupFailed = true;
      if (input.onCleanupFailure) {
        try {
          await input.onCleanupFailure(stored);
        } catch {
          // Cleanup reporting is best-effort and must not expose the original persistence error.
        }
      }
    }
    throw new StorageCompensationError(cleanupFailed);
  }
}
