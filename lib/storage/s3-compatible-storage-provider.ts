import { createHash, createHmac } from "node:crypto";
import type { S3StorageConfig } from "@/lib/storage/config";
import { readS3StorageConfig } from "@/lib/storage/config";
import { assertStorageKey, buildStorageObjectName, validateUploadFile } from "@/lib/storage/file-safety";
import type { StorageInventoryObject, StorageProvider, StoredFileMetadata } from "@/lib/storage/types";

const service = "s3";

export function createS3CompatibleStorageProvider(config = readS3StorageConfig()): StorageProvider {
  return new S3CompatibleStorageProvider(config);
}

class S3CompatibleStorageProvider implements StorageProvider {
  constructor(private readonly config: S3StorageConfig) {}

  async upload(file: File, folder = "documents") {
    await validateUploadFile(file);
    const objectName = buildStorageObjectName(file, folder, this.config.keyPrefix);
    const body = Buffer.from(await file.arrayBuffer());
    const payloadHash = sha256Hex(body);
    const uploadUrl = buildObjectUrl(this.config.endpoint, this.config.bucket, objectName.key);
    const headers = this.signedPutHeaders(uploadUrl, file.type, payloadHash, file.size);

    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers,
      body: new Uint8Array(body),
      cache: "no-store",
      signal: AbortSignal.timeout(this.config.requestTimeoutMs)
    });

    if (!response.ok) {
      throw new Error(`Storage upload failed with status ${response.status}.`);
    }

    return {
      fileName: objectName.displayName,
      fileUrl: internalS3FileUrl(this.config.bucket, objectName.key),
      storageKey: objectName.key,
      mimeType: file.type,
      size: file.size
    };
  }

  async delete(storageKey: string) {
    assertStorageKey(storageKey);
    const deleteUrl = buildObjectUrl(this.config.endpoint, this.config.bucket, storageKey);
    const headers = this.signedDeleteHeaders(deleteUrl);
    const response = await fetch(deleteUrl, { method: "DELETE", headers, cache: "no-store", signal: AbortSignal.timeout(this.config.requestTimeoutMs) });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Storage cleanup failed with status ${response.status}.`);
    }
  }

  async read(storageKey: string) {
    assertStorageKey(storageKey);
    const readUrl = buildObjectUrl(this.config.endpoint, this.config.bucket, storageKey);
    const response = await fetch(readUrl, { method: "GET", headers: this.signedReadHeaders(readUrl), cache: "no-store", signal: AbortSignal.timeout(this.config.requestTimeoutMs) });
    if (!response.ok) throw new Error(`Storage read failed with status ${response.status}.`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async head(storageKey: string): Promise<StoredFileMetadata> {
    assertStorageKey(storageKey);
    const headUrl = buildObjectUrl(this.config.endpoint, this.config.bucket, storageKey);
    const response = await fetch(headUrl, { method: "HEAD", headers: this.signedHeadHeaders(headUrl), cache: "no-store", signal: AbortSignal.timeout(this.config.requestTimeoutMs) });
    if (!response.ok) throw new Error(`Storage head failed with status ${response.status}.`);
    return {
      storageKey,
      mimeType: response.headers.get("content-type"),
      size: Number(response.headers.get("content-length") ?? response.headers.get("x-amz-meta-file-size") ?? 0),
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified") ? new Date(response.headers.get("last-modified")!) : null
    };
  }

  async list(prefix: string, limit = 100): Promise<StorageInventoryObject[]> {
    const safePrefix = safeInventoryPrefix(prefix);
    const listUrl = buildBucketUrl(this.config.endpoint, this.config.bucket);
    listUrl.searchParams.set("list-type", "2");
    listUrl.searchParams.set("prefix", safePrefix);
    listUrl.searchParams.set("max-keys", String(Math.min(Math.max(limit, 1), 1000)));
    const response = await fetch(listUrl, { method: "GET", headers: this.signedListHeaders(listUrl), cache: "no-store", signal: AbortSignal.timeout(this.config.requestTimeoutMs) });
    if (!response.ok) throw new Error(`Storage inventory failed with status ${response.status}.`);
    const xml = await response.text();
    return parseListObjectsResponse(xml).map((item) => ({
      storageKey: item.key,
      size: item.size,
      mimeType: null,
      etag: item.etag,
      lastModified: item.lastModified
    }));
  }

  private signedPutHeaders(url: URL, contentType: string, payloadHash: string, fileSize: number) {
    return this.signedHeaders("PUT", url, payloadHash, [
      `content-type:${contentType}`,
      `host:${url.host}`,
      `x-amz-content-sha256:${payloadHash}`,
      "x-amz-date:__AMZ_DATE__",
      `x-amz-meta-file-size:${fileSize}`
    ], { "Content-Type": contentType, "X-Amz-Meta-File-Size": String(fileSize) });
  }

  private signedDeleteHeaders(url: URL) {
    return this.signedHeaders("DELETE", url, sha256Hex(""));
  }

  private signedReadHeaders(url: URL) {
    return this.signedHeaders("GET", url, sha256Hex(""));
  }

  private signedHeadHeaders(url: URL) {
    return this.signedHeaders("HEAD", url, sha256Hex(""));
  }

  private signedListHeaders(url: URL) {
    return this.signedHeaders("GET", url, sha256Hex(""));
  }

  private signedHeaders(method: string, url: URL, payloadHash: string, headerLines?: string[], extraHeaders: Record<string, string> = {}) {
    const now = new Date();
    const amzDate = toAmzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${this.config.region}/${service}/aws4_request`;
    const canonicalHeaderLines = (headerLines ?? [
      `host:${url.host}`,
      `x-amz-content-sha256:${payloadHash}`,
      "x-amz-date:__AMZ_DATE__"
    ]).map((line) => line.replace("__AMZ_DATE__", amzDate));
    const canonicalHeaders = canonicalHeaderLines.join("\n") + "\n";
    const signedHeaders = canonicalHeaderLines.map((line) => line.split(":")[0]).join(";");
    const canonicalRequest = [
      method,
      url.pathname,
      canonicalQueryString(url),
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
      ...extraHeaders,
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

function buildBucketUrl(endpoint: string, bucket: string) {
  const baseUrl = new URL(endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
  return new URL(encodePathSegment(bucket), baseUrl);
}

function internalS3FileUrl(bucket: string, key: string) {
  return `s3://${bucket}/${key.split("/").map(encodePathSegment).join("/")}`;
}

function encodePathSegment(segment: string) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function sha256Hex(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalQueryString(url: URL) {
  return Array.from(url.searchParams.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

function safeInventoryPrefix(prefix: string) {
  const clean = prefix.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.includes("..") || /[\u0000-\u001f\u007f]/.test(clean)) throw new Error("Invalid storage inventory prefix.");
  return clean.endsWith("/") ? clean : `${clean}/`;
}

function parseListObjectsResponse(xml: string) {
  const contents = Array.from(xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g));
  return contents.map((match) => {
    const block = match[1] ?? "";
    const key = decodeXml(textOf(block, "Key"));
    return {
      key,
      size: Number(textOf(block, "Size") || 0),
      etag: decodeXml(textOf(block, "ETag")).replace(/^"|"$/g, "") || null,
      lastModified: textOf(block, "LastModified") ? new Date(textOf(block, "LastModified")) : null
    };
  }).filter((item) => item.key);
}

function textOf(xml: string, tag: string) {
  return xml.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`))?.[1] ?? "";
}

function decodeXml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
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
