import "server-only";

import { createHash, createHmac } from "node:crypto";
import type { S3StorageConfig } from "@/lib/storage/config";
import { readS3StorageConfig } from "@/lib/storage/config";
import { assertStorageKey, buildStorageObjectName, validateUploadFile } from "@/lib/storage/file-safety";
import type { StorageProvider } from "@/lib/storage/types";

const service = "s3";

export function createS3CompatibleStorageProvider(config = readS3StorageConfig()): StorageProvider {
  return new S3CompatibleStorageProvider(config);
}

class S3CompatibleStorageProvider implements StorageProvider {
  constructor(private readonly config: S3StorageConfig) {}

  async upload(file: File, folder = "documents") {
    await validateUploadFile(file);
    const objectName = buildStorageObjectName(file, folder);
    const body = Buffer.from(await file.arrayBuffer());
    const payloadHash = sha256Hex(body);
    const uploadUrl = buildObjectUrl(this.config.endpoint, this.config.bucket, objectName.key);
    const headers = this.signedPutHeaders(uploadUrl, file.type, payloadHash);

    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers,
      body: new Uint8Array(body),
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error(`Storage upload failed with status ${response.status}.`);
    }

    return {
      fileName: objectName.displayName,
      fileUrl: publicFileUrl(this.config.publicBaseUrl, uploadUrl, objectName.key),
      storageKey: objectName.key,
      mimeType: file.type,
      size: file.size
    };
  }

  async delete(storageKey: string) {
    assertStorageKey(storageKey);
    const deleteUrl = buildObjectUrl(this.config.endpoint, this.config.bucket, storageKey);
    const headers = this.signedDeleteHeaders(deleteUrl);
    const response = await fetch(deleteUrl, { method: "DELETE", headers, cache: "no-store" });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Storage cleanup failed with status ${response.status}.`);
    }
  }

  private signedPutHeaders(url: URL, contentType: string, payloadHash: string) {
    const now = new Date();
    const amzDate = toAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${this.config.region}/${service}/aws4_request`;
    const canonicalHeaders = [
      `content-type:${contentType}`,
      `host:${url.host}`,
      `x-amz-content-sha256:${payloadHash}`,
      `x-amz-date:${amzDate}`
    ].join("\n") + "\n";
    const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      "PUT",
      url.pathname,
      url.searchParams.toString(),
      canonicalHeaders,
      signedHeaders,
      payloadHash
    ].join("\n");
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest)
    ].join("\n");
    const signature = hmacHex(signingKey(this.config.secretAccessKey, dateStamp, this.config.region), stringToSign);

    return {
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      "Content-Type": contentType,
      "X-Amz-Content-Sha256": payloadHash,
      "X-Amz-Date": amzDate
    };
  }

  private signedDeleteHeaders(url: URL) {
    const now = new Date();
    const amzDate = toAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex("");
    const credentialScope = `${dateStamp}/${this.config.region}/${service}/aws4_request`;
    const canonicalHeaders = [
      `host:${url.host}`,
      `x-amz-content-sha256:${payloadHash}`,
      `x-amz-date:${amzDate}`
    ].join("\n") + "\n";
    const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [
      "DELETE",
      url.pathname,
      url.searchParams.toString(),
      canonicalHeaders,
      signedHeaders,
      payloadHash
    ].join("\n");
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest)
    ].join("\n");
    const signature = hmacHex(signingKey(this.config.secretAccessKey, dateStamp, this.config.region), stringToSign);

    return {
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      "X-Amz-Content-Sha256": payloadHash,
      "X-Amz-Date": amzDate
    };
  }
}

function buildObjectUrl(endpoint: string, bucket: string, key: string) {
  const baseUrl = new URL(endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
  const pathname = [bucket, ...key.split("/")].map(encodePathSegment).join("/");
  return new URL(pathname, baseUrl);
}

function publicFileUrl(publicBaseUrl: string | undefined, uploadUrl: URL, key: string) {
  if (!publicBaseUrl) return uploadUrl.toString();

  const baseUrl = publicBaseUrl.endsWith("/") ? publicBaseUrl : `${publicBaseUrl}/`;
  return new URL(key.split("/").map(encodePathSegment).join("/"), baseUrl).toString();
}

function encodePathSegment(segment: string) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function sha256Hex(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

function signingKey(secretAccessKey: string, dateStamp: string, region: string) {
  const dateKey = hmacBuffer(`AWS4${secretAccessKey}`, dateStamp);
  const regionKey = hmacBuffer(dateKey, region);
  const serviceKey = hmacBuffer(regionKey, service);
  return hmacBuffer(serviceKey, "aws4_request");
}

function hmacBuffer(key: string | Buffer, value: string) {
  return createHmac("sha256", key).update(value).digest();
}

function hmacHex(key: Buffer, value: string) {
  return createHmac("sha256", key).update(value).digest("hex");
}

function toAmzDate(date: Date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}
