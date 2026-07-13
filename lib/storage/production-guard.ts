import "server-only";

import { getStorageProviderName } from "@/lib/storage/config";

export function isLocalUploadDisabledInProduction() {
  return getStorageProviderName() === "LOCAL" && process.env.NODE_ENV === "production" && process.env.ALLOW_LOCAL_UPLOADS_IN_PRODUCTION !== "true";
}

export function uploadStorageWarning() {
  if (!isLocalUploadDisabledInProduction()) return null;
  return "Production/Vercel ortamında local dosya yükleme kalıcı değildir. S3/R2/MinIO bağlanana kadar belge yükleme geçici olarak kapalıdır.";
}

export function assertLocalUploadAllowed() {
  const warning = uploadStorageWarning();
  if (warning) throw new Error(warning);
}
