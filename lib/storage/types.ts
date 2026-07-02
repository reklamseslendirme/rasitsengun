export type StoredFile = {
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
};

export type StorageProvider = {
  upload(file: File, folder?: string): Promise<StoredFile>;
};
