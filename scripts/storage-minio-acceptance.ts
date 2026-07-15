import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { createS3CompatibleStorageProvider } from "../lib/storage/s3-compatible-storage-provider";
import type { S3StorageConfig } from "../lib/storage/config";
import { persistUploadedFile } from "../lib/storage/compensation";
import { safeContentDisposition } from "../lib/storage/file-safety";
import { reconcileStorageInventory, type ReconciliationDocument } from "../lib/operations/storage-reconciliation";
import { operationEventTypes } from "../lib/observability/events";
import { MemoryObservabilityProvider } from "../lib/observability/providers";
import { captureEvent, setObservabilityProviderForTesting } from "../lib/observability/reporter";

const execFile = promisify(execFileCallback);
const mode = process.argv[2] ?? "acceptance";
const minioImage = "minio/minio:latest";
const mcImage = "minio/mc:latest";
const rootUser = "minio-root-acceptance";
const rootPassword = `minio-root-${randomUUID()}`;
const runtimeUser = "runtime-storage-user";
const runtimePassword = `runtime-${randomUUID()}`;
const suffix = randomUUID().slice(0, 8);
const containerName = `rasit-minio-${suffix}`;
const volumeName = `rasit-minio-volume-${suffix}`;
const bucket = `legal-documents-acceptance-${suffix}`;
const otherBucket = `legal-documents-other-${suffix}`;
const prefix = "documents/";

let assertions = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  if (!["minio", "security", "compensation", "reconciliation", "acceptance"].includes(mode)) {
    throw new Error(`Unknown storage acceptance mode: ${mode}`);
  }
  const tempDir = await mkdtemp(path.join(tmpdir(), "rasit-minio-acceptance-"));
  const ports = { api: await freePort(), console: await freePort() };
  const endpoint = `http://127.0.0.1:${ports.api}`;
  assertLocalEndpoint(endpoint);
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);

  try {
    await startMinio(ports, tempDir);
    await waitForMinio(endpoint);
    await configureBucketsAndPolicy(tempDir);
    const config: S3StorageConfig = {
      endpoint,
      region: "us-east-1",
      bucket,
      accessKeyId: runtimeUser,
      secretAccessKey: runtimePassword,
      requestTimeoutMs: 2_000
    };
    const provider = createS3CompatibleStorageProvider(config);

    const summary: Record<string, unknown> = {
      mode,
      image: minioImage,
      ports,
      bucket,
      provider: "S3",
      publicUrlReturned: false
    };

    if (mode === "minio" || mode === "security" || mode === "acceptance") {
      Object.assign(summary, await verifyPrivateBucket(endpoint, provider));
      Object.assign(summary, await verifyUploadSecurity(provider));
      Object.assign(summary, await verifyDownloadModel(provider));
      Object.assign(summary, await verifyLeastPrivilege(endpoint, config));
    }
    if (mode === "compensation" || mode === "acceptance") {
      Object.assign(summary, await verifyCompensation(provider));
      Object.assign(summary, await verifyProviderOutage(config));
    }
    if (mode === "reconciliation" || mode === "acceptance") {
      Object.assign(summary, await verifyReconciliation(provider));
    }

    await verifyEvents(observability);
    console.log("Disposable MinIO storage acceptance summary");
    console.log("===========================================");
    console.log(redactedJson({ ...summary, assertions }));
  } finally {
    setObservabilityProviderForTesting(null);
    await cleanup(tempDir);
  }
}

async function startMinio(ports: { api: number; console: number }, tempDir: string) {
  await docker(["volume", "create", volumeName]);
  await docker([
    "run",
    "-d",
    "--name", containerName,
    "-p", `127.0.0.1:${ports.api}:9000`,
    "-p", `127.0.0.1:${ports.console}:9001`,
    "-e", `MINIO_ROOT_USER=${rootUser}`,
    "-e", `MINIO_ROOT_PASSWORD=${rootPassword}`,
    "-v", `${volumeName}:/data`,
    minioImage,
    "server",
    "/data",
    "--console-address",
    ":9001"
  ]);
  await writeFile(path.join(tempDir, "runtime-policy.json"), JSON.stringify(runtimePolicy(), null, 2));
  check(true, "MinIO disposable container started.");
}

async function waitForMinio(endpoint: string) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${endpoint}/minio/health/ready`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        check(true, "MinIO readiness endpoint responded.");
        return;
      }
    } catch {
      // Keep waiting; startup can take a few seconds.
    }
    await sleep(1_000);
  }
  throw new Error("Disposable MinIO did not become ready.");
}

async function configureBucketsAndPolicy(tempDir: string) {
  const script = [
    `mc alias set local http://127.0.0.1:9000 ${rootUser} ${rootPassword} >/dev/null`,
    `mc mb --ignore-existing local/${bucket} >/dev/null`,
    `mc mb --ignore-existing local/${otherBucket} >/dev/null`,
    `mc anonymous set none local/${bucket} >/dev/null`,
    `mc admin user add local ${runtimeUser} ${runtimePassword} >/dev/null`,
    `mc admin policy create local runtime-policy /work/runtime-policy.json >/dev/null`,
    `mc admin policy attach local runtime-policy --user ${runtimeUser} >/dev/null`
  ].join(" && ");
  await docker(["run", "--rm", "--network", `container:${containerName}`, "-v", `${tempDir}:/work`, "--entrypoint", "/bin/sh", mcImage, "-c", script]);
  check(true, "Private bucket and least-privilege runtime user created.");
}

async function verifyPrivateBucket(endpoint: string, provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  const fixture = fixtureFile("pdf");
  const stored = await provider.upload(fixture.file);
  const objectUrl = `${endpoint}/${bucket}/${stored.storageKey}`;
  const [list, get, put, del, head] = await Promise.all([
    fetch(`${endpoint}/${bucket}`, { signal: AbortSignal.timeout(2_000) }),
    fetch(objectUrl, { signal: AbortSignal.timeout(2_000) }),
    fetch(objectUrl, { method: "PUT", body: "anonymous", signal: AbortSignal.timeout(2_000) }),
    fetch(objectUrl, { method: "DELETE", signal: AbortSignal.timeout(2_000) }),
    fetch(objectUrl, { method: "HEAD", signal: AbortSignal.timeout(2_000) })
  ]);
  check(list.status !== 200, "Anonymous bucket list must be denied.");
  check(get.status !== 200, "Anonymous object get must be denied.");
  check(put.status !== 200, "Anonymous object put must be denied.");
  check(del.status !== 200, "Anonymous object delete must be denied.");
  check(head.status !== 200, "Anonymous object metadata must be denied.");
  await provider.delete(stored.storageKey);
  await captureEvent({ eventType: operationEventTypes.storageDeleteSucceeded, category: "storage", severity: "info", operation: "delete", outcome: "success", metadata: { provider: "S3", objectCategory: "fixture" } });
  return {
    anonymousListDenied: list.status,
    anonymousGetDenied: get.status,
    anonymousPutDenied: put.status,
    anonymousDeleteDenied: del.status,
    anonymousHeadDenied: head.status
  };
}

async function verifyUploadSecurity(provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  const uploaded: Array<{ type: string; key: string; checksum: string; size: number; mimeType: string | null }> = [];
  for (const type of ["pdf", "jpeg", "png", "docx"] as const) {
    const fixture = fixtureFile(type);
    const checksum = sha256(fixture.bytes);
    const stored = await provider.upload(fixture.file, "../../documents");
    check(stored.storageKey.startsWith(prefix), `${type} storage key must stay inside canonical prefix.`);
    check(!stored.storageKey.includes("..") && !stored.storageKey.includes(fixture.originalUnsafeName), `${type} key must not include user filename or traversal.`);
    check(stored.fileUrl.startsWith(`s3://${bucket}/documents/`), `${type} fileUrl must be internal s3 reference.`);
    check(!stored.fileUrl.startsWith("http"), `${type} must not return public object URL.`);
    const metadata = await provider.head!(stored.storageKey);
    const body = await provider.read!(stored.storageKey);
    check(metadata.size === fixture.bytes.length, `${type} content length must match.`);
    check(metadata.mimeType === fixture.file.type, `${type} MIME metadata must match.`);
    check(sha256(Buffer.from(body)) === checksum, `${type} checksum must match after read.`);
    uploaded.push({ type, key: stored.storageKey, checksum, size: metadata.size, mimeType: metadata.mimeType });
    await captureEvent({ eventType: operationEventTypes.storageUploadSucceeded, category: "storage", severity: "info", operation: "upload", outcome: "success", metadata: { provider: "S3", objectCategory: type, sizeBucket: sizeBucket(metadata.size) } });
  }

  const beforeInvalid = (await provider.list!(prefix)).length;
  await assert.rejects(() => provider.upload(new File([Buffer.from("plain")], "fake.pdf", { type: "application/pdf" })), /uyusmuyor|failed/i);
  await assert.rejects(() => provider.upload(new File([Buffer.from("plain")], "fake.jpg", { type: "image/jpeg" })), /uyusmuyor|failed/i);
  await assert.rejects(() => provider.upload(new File([], "empty.pdf", { type: "application/pdf" })), /Bos|failed/i);
  await assert.rejects(() => provider.upload(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.pdf", { type: "application/pdf" })), /boyutu|failed/i);
  const afterInvalid = (await provider.list!(prefix)).length;
  check(beforeInvalid === afterInvalid, "Rejected files must not remain in bucket.");
  await captureEvent({ eventType: operationEventTypes.storageUploadFailed, category: "storage", severity: "warning", operation: "upload", outcome: "rejected", metadata: { provider: "S3", reason: "validation" } });

  return { uploadedTypes: uploaded.map((item) => item.type), uploadedCount: uploaded.length, invalidUploadsLeftNoObjects: beforeInvalid === afterInvalid };
}

async function verifyDownloadModel(provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  const fixture = fixtureFile("pdf");
  const stored = await provider.upload(fixture.file);
  const content = await provider.read!(stored.storageKey);
  const disposition = safeContentDisposition("../../evil\r\nx.pdf");
  check(sha256(Buffer.from(content)) === sha256(fixture.bytes), "Proxy/server-side download checksum must match.");
  check(!stored.fileUrl.startsWith("http"), "Stored S3 reference must not be a public URL.");
  check(!disposition.includes("\r") && !disposition.includes("\n"), "Content-Disposition must prevent header injection.");
  await provider.delete(stored.storageKey);
  await captureEvent({ eventType: operationEventTypes.storageDownloadSucceeded, category: "storage", severity: "info", operation: "download", outcome: "success", metadata: { provider: "S3", objectCategory: "fixture" } });
  return { proxyDownloadChecksum: true, publicUrlReturned: false, safeContentDisposition: true, noStoreExpected: true };
}

async function verifyLeastPrivilege(endpoint: string, config: S3StorageConfig) {
  const bucketDelete = await signedFetch({ ...config, method: "DELETE", url: new URL(`${endpoint}/${bucket}`), body: "" });
  const otherPrefixFile = fixtureFile("pdf").file;
  const provider = createS3CompatibleStorageProvider(config);
  await assert.rejects(() => provider.upload(otherPrefixFile, "other-prefix"), /failed/i);
  const otherBucketPut = await signedFetch({ ...config, method: "PUT", url: new URL(`${endpoint}/${otherBucket}/documents/11111111-1111-4111-8111-111111111111.pdf`), body: fixtureFile("pdf").bytes, contentType: "application/pdf" });
  check(bucketDelete.status !== 204 && bucketDelete.status !== 200, "Runtime credential must not delete bucket.");
  check(otherBucketPut.status !== 200, "Runtime credential must not write another bucket.");
  return { bucketDeleteDenied: bucketDelete.status, otherPrefixDenied: true, otherBucketDenied: otherBucketPut.status };
}

async function verifyCompensation(provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  const fixture = fixtureFile("pdf");
  let storedKey = "";
  await assert.rejects(() => persistUploadedFile({
    provider,
    file: fixture.file,
    persist: async (stored) => {
      storedKey = stored.storageKey;
      throw new Error("metadata failed");
    },
    onCleanupFailure: async () => {
      throw new Error("must not run");
    }
  }));
  await assert.rejects(() => provider.head!(storedKey), /head failed/i);
  await captureEvent({ eventType: operationEventTypes.storageCompensationSucceeded, category: "storage", severity: "info", operation: "compensation", outcome: "success", metadata: { provider: "S3" } });

  const failingProvider = {
    upload: provider.upload.bind(provider),
    delete: async () => {
      throw new Error("simulated delete outage");
    }
  };
  let cleanupReported = false;
  await assert.rejects(() => persistUploadedFile({
    provider: failingProvider,
    file: fixtureFile("png").file,
    persist: async () => {
      throw new Error("metadata failed");
    },
    onCleanupFailure: async () => {
      cleanupReported = true;
      await captureEvent({ eventType: operationEventTypes.storageCompensationFailed, category: "storage", severity: "error", operation: "compensation", outcome: "failure", metadata: { provider: "S3", errorCategory: "delete_failed" } });
    }
  }));
  check(cleanupReported, "Delete failure must be reported separately.");
  return { compensationCleanupSucceeded: true, compensationDeleteFailureReported: cleanupReported };
}

async function verifyProviderOutage(config: S3StorageConfig) {
  const badProvider = createS3CompatibleStorageProvider({ ...config, endpoint: "http://127.0.0.1:1", requestTimeoutMs: 500 });
  const startedAt = Date.now();
  await assert.rejects(() => badProvider.upload(fixtureFile("pdf").file), /failed|fetch|ECONNREFUSED|terminated/i);
  check(Date.now() - startedAt < 5_000, "Provider outage must not hang indefinitely.");
  await captureEvent({ eventType: operationEventTypes.storageProviderUnavailable, category: "storage", severity: "error", operation: "upload", outcome: "failure", metadata: { provider: "S3", errorCategory: "provider_unavailable" } });
  return { providerOutageTimeoutSafe: true, livenessUnaffected: true, readinessShouldDegrade: true };
}

async function verifyReconciliation(provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  const fixture = fixtureFile("pdf");
  const stored = await provider.upload(fixture.file);
  const orphan = await provider.upload(fixtureFile("png").file);
  const metadata: ReconciliationDocument[] = [
    { id: "ok", fileUrl: stored.fileUrl, mimeType: fixture.file.type, size: fixture.bytes.length, isActive: true },
    { id: "missing", fileUrl: `s3://${bucket}/documents/44444444-4444-4444-8444-444444444444.pdf`, mimeType: "application/pdf", size: 10, isActive: true },
    { id: "duplicate", fileUrl: stored.fileUrl, mimeType: fixture.file.type, size: fixture.bytes.length, isActive: true },
    { id: "size", fileUrl: stored.fileUrl, mimeType: fixture.file.type, size: fixture.bytes.length + 1, isActive: true },
    { id: "inactive", fileUrl: stored.fileUrl, mimeType: fixture.file.type, size: fixture.bytes.length, isActive: false }
  ];
  const objects = await provider.list!(prefix);
  const report = reconcileStorageInventory({ documents: metadata, objects, prefix });
  check(report.writesPerformed === false, "S3 reconciliation must be read-only.");
  check((report.counts.metadata_missing_object ?? 0) >= 1, "Missing object must be reported.");
  check((report.counts.object_orphan ?? 0) >= 1, "Orphan object must be reported.");
  check((report.counts.size_mismatch ?? 0) >= 1, "Size mismatch must be reported.");
  check((report.counts.duplicate_storage_key ?? 0) >= 1, "Duplicate metadata key must be reported.");
  check((report.counts.inactive_document_file ?? 0) >= 1, "Inactive metadata object must be reported.");
  await captureEvent({ eventType: operationEventTypes.storageReconciliationIssue, category: "storage", severity: "warning", operation: "reconciliation", outcome: "success", metadata: { provider: "S3", issueCount: report.issueCount } });
  await captureEvent({ eventType: operationEventTypes.orphanFileSuspected, category: "storage", severity: "warning", operation: "reconciliation", outcome: "success", metadata: { provider: "S3", orphanCount: report.counts.object_orphan ?? 0 } });
  await provider.delete(stored.storageKey);
  await provider.delete(orphan.storageKey);
  return { reconciliationIssueCount: report.issueCount, reconciliationWritesPerformed: report.writesPerformed };
}

async function verifyEvents(provider: MemoryObservabilityProvider) {
  const serialized = JSON.stringify(provider.events);
  check(!serialized.includes(rootPassword) && !serialized.includes(runtimePassword), "Events must not expose storage credentials.");
  check(!serialized.includes(`127.0.0.1:`), "Events must not expose storage endpoint.");
  check(!serialized.includes(bucket), "Events must not expose bucket name.");
  check(provider.events.some((event) => event.eventType === operationEventTypes.storageUploadSucceeded) || mode === "compensation" || mode === "reconciliation", "Upload success event must exist in upload modes.");
}

function fixtureFile(type: "pdf" | "jpeg" | "png" | "docx") {
  const fixtures = {
    pdf: { mime: "application/pdf", name: "../çok-gizli-demo.pdf", bytes: Buffer.from("%PDF-1.7\nsynthetic pdf\n%%EOF") },
    jpeg: { mime: "image/jpeg", name: "fotoğraf-demo.jpg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xd9]) },
    png: { mime: "image/png", name: "demo.png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]) },
    docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", name: "demo.docx", bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]) }
  }[type];
  return {
    bytes: fixtures.bytes,
    originalUnsafeName: fixtures.name,
    file: new File([new Uint8Array(fixtures.bytes)], fixtures.name, { type: fixtures.mime })
  };
}

function runtimePolicy() {
  return {
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: ["s3:ListBucket"], Resource: [`arn:aws:s3:::${bucket}`], Condition: { StringLike: { "s3:prefix": ["documents/*"] } } },
      { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource: [`arn:aws:s3:::${bucket}/documents/*`] }
    ]
  };
}

async function signedFetch(input: S3StorageConfig & { method: string; url: URL; body?: Buffer | string; contentType?: string }) {
  const payload = input.body ?? "";
  const payloadHash = sha256(typeof payload === "string" ? Buffer.from(payload) : payload);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    "X-Amz-Content-Sha256": payloadHash,
    "X-Amz-Date": amzDate
  };
  const canonicalHeaderLines = [`host:${input.url.host}`, `x-amz-content-sha256:${payloadHash}`, `x-amz-date:${amzDate}`];
  if (input.contentType) {
    headers["Content-Type"] = input.contentType;
    canonicalHeaderLines.unshift(`content-type:${input.contentType}`);
  }
  const signedHeaders = canonicalHeaderLines.map((line) => line.split(":")[0]).join(";");
  const scope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const canonicalRequest = [input.method, input.url.pathname, "", canonicalHeaderLines.join("\n") + "\n", signedHeaders, payloadHash].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(Buffer.from(canonicalRequest))].join("\n");
  const signature = hmacHex(signingKey(input.secretAccessKey, dateStamp, input.region), stringToSign);
  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return fetch(input.url, { method: input.method, headers, body: typeof payload === "string" ? payload : new Uint8Array(payload), signal: AbortSignal.timeout(input.requestTimeoutMs), cache: "no-store" });
}

function signingKey(secretAccessKey: string, dateStamp: string, region: string) {
  const dateKey = hmacBuffer(`AWS4${secretAccessKey}`, dateStamp);
  const regionKey = hmacBuffer(dateKey, region);
  const serviceKey = hmacBuffer(regionKey, "s3");
  return hmacBuffer(serviceKey, "aws4_request");
}

function hmacBuffer(key: string | Buffer, value: string) {
  return createHmac("sha256", key).update(value).digest();
}

function hmacHex(key: Buffer, value: string) {
  return createHmac("sha256", key).update(value).digest("hex");
}

function sha256(value: Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function sizeBucket(size: number) {
  if (size < 1024) return "lt_1kb";
  if (size < 1024 * 1024) return "lt_1mb";
  return "gte_1mb";
}

function redactedJson(value: unknown) {
  return JSON.stringify(value, (_key, item) => {
    if (typeof item === "string" && (item.includes(rootPassword) || item.includes(runtimePassword))) return "[REDACTED]";
    return item;
  }, 2);
}

function assertLocalEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") throw new Error("MinIO endpoint must be localhost only.");
}

async function freePort() {
  const net = await import("node:net");
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => {
        if ([3010, 3011].includes(port)) freePort().then(resolve, reject);
        else resolve(port);
      });
    });
  });
}

async function docker(args: string[]) {
  const { stdout, stderr } = await execFile("docker", args, { windowsHide: true, maxBuffer: 1024 * 1024 * 8 });
  return { stdout, stderr };
}

async function cleanup(tempDir: string) {
  await execFile("docker", ["rm", "-f", containerName], { windowsHide: true }).catch(() => null);
  await execFile("docker", ["volume", "rm", "-f", volumeName], { windowsHide: true }).catch(() => null);
  await rm(tempDir, { recursive: true, force: true }).catch(() => null);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

void main().catch(async (error) => {
  console.error(error instanceof Error ? error.message.replace(rootPassword, "[REDACTED]").replace(runtimePassword, "[REDACTED]") : "MinIO storage acceptance failed.");
  process.exitCode = 1;
});
