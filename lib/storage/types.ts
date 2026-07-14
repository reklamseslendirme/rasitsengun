export type StoredFile = {
  fileName: string;
  fileUrl: string;
  storageKey: string;
  mimeType: string;
  size: number;
};

export type StorageProvider = {
  upload(file: File, folder?: string): Promise<StoredFile>;
  delete(storageKey: string): Promise<void>;
};
