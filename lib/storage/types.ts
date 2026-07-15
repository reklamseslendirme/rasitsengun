export type StoredFile = {
  fileName: string;
  fileUrl: string;
  storageKey: string;
  mimeType: string;
  size: number;
};

export type StoredFileMetadata = {
  storageKey: string;
  mimeType: string | null;
  size: number;
  etag?: string | null;
  lastModified?: Date | null;
};

export type StorageInventoryObject = StoredFileMetadata;

export type StorageProvider = {
  upload(file: File, folder?: string): Promise<StoredFile>;
  delete(storageKey: string): Promise<void>;
  read?(storageKey: string): Promise<Uint8Array>;
  head?(storageKey: string): Promise<StoredFileMetadata>;
  list?(prefix: string, limit?: number): Promise<StorageInventoryObject[]>;
};
