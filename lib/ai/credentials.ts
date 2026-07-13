import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const MIN_SECRET_BYTES = 32;

export type EncryptedCredential = {
  encryptedCredential: string;
  credentialIv: string;
  credentialAuthTag: string;
};

export class CredentialEncryptionError extends Error {
  constructor(message: string, public code: "missing_key" | "weak_key" | "decrypt_failed") {
    super(message);
  }
}

export function assertEncryptionKeyAvailable() {
  encryptionKey();
}

export function encryptCredential(credential: string): EncryptedCredential {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(credential.trim(), "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedCredential: encrypted.toString("base64"),
    credentialIv: iv.toString("base64"),
    credentialAuthTag: authTag.toString("base64")
  };
}

export function decryptCredential(input: EncryptedCredential) {
  try {
    const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(input.credentialIv, "base64"));
    decipher.setAuthTag(Buffer.from(input.credentialAuthTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(input.encryptedCredential, "base64")),
      decipher.final()
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof CredentialEncryptionError) throw error;
    throw new CredentialEncryptionError("Credential could not be decrypted.", "decrypt_failed");
  }
}

function encryptionKey() {
  const secret = process.env.AI_CREDENTIALS_ENCRYPTION_KEY;
  if (!secret) {
    throw new CredentialEncryptionError("AI_CREDENTIALS_ENCRYPTION_KEY is required to store AI credentials.", "missing_key");
  }
  if (Buffer.byteLength(secret, "utf8") < MIN_SECRET_BYTES) {
    throw new CredentialEncryptionError("AI_CREDENTIALS_ENCRYPTION_KEY must be at least 32 bytes.", "weak_key");
  }
  return createHash("sha256").update(secret).digest();
}
