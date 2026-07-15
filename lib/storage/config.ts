export type StorageProviderName = "LOCAL" | "S3";

export type S3StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  keyPrefix?: string;
  publicBaseUrl?: string;
  requestTimeoutMs: number;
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
    keyPrefix: optionalEnv("S3_KEY_PREFIX"),
    publicBaseUrl: optionalEnv("S3_PUBLIC_BASE_URL"),
    requestTimeoutMs: numberEnv("S3_REQUEST_TIMEOUT_MS", 10_000)
  };
}

export function storageRuntimeStatus(env: Record<string, string | undefined> = process.env) {
  const provider = (env.STORAGE_PROVIDER ?? "LOCAL").trim().toUpperCase();
  const s3Configured = provider === "S3" && ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].every((key) => Boolean(env[key]?.trim()));
  const publicBucket = env.S3_BUCKET_PUBLIC?.trim().toLowerCase() === "true";
  return {
    provider,
    configured: provider === "LOCAL" || s3Configured,
    privateAccessExpected: provider === "S3" && !publicBucket,
    publicBucket,
    disposableAcceptancePassed: env.STORAGE_DISPOSABLE_ACCEPTANCE_PASSED === "true",
    stagingAcceptancePassed: env.STAGING_STORAGE_ACCEPTANCE_PASSED === "true",
    deleteCapabilityExpected: provider === "S3",
    reconciliationCapabilityExpected: provider === "S3"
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

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
