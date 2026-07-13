import "server-only";

export type StorageProviderName = "LOCAL" | "S3";

export type S3StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl?: string;
};

export function getStorageProviderName(): StorageProviderName {
  const value = (process.env.STORAGE_PROVIDER ?? "LOCAL").trim().toUpperCase();
  if (value === "LOCAL" || value === "S3") return value;
  throw new Error("Unsupported STORAGE_PROVIDER. Use LOCAL or S3.");
}

export function readS3StorageConfig(): S3StorageConfig {
  return {
    endpoint: requiredEnv("S3_ENDPOINT"),
    region: requiredEnv("S3_REGION"),
    bucket: requiredEnv("S3_BUCKET"),
    accessKeyId: requiredEnv("S3_ACCESS_KEY_ID"),
    secretAccessKey: requiredEnv("S3_SECRET_ACCESS_KEY"),
    publicBaseUrl: optionalEnv("S3_PUBLIC_BASE_URL")
  };
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required when STORAGE_PROVIDER=S3.`);
  return value;
}

function optionalEnv(name: string) {
  const value = process.env[name]?.trim();
  return value || undefined;
}
