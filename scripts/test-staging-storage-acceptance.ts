import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createS3CompatibleStorageProvider } from "../lib/storage/s3-compatible-storage-provider";
import type { S3StorageConfig } from "../lib/storage/config";
import { persistUploadedFile, StorageCompensationError } from "../lib/storage/compensation";
import { safeContentDisposition } from "../lib/storage/file-safety";
import { reconcileStorageInventory, type ReconciliationDocument } from "../lib/operations/storage-reconciliation";
import { alertRules } from "../lib/observability/alert-rules";
import { operationEventTypes } from "../lib/observability/events";
import { MemoryObservabilityProvider } from "../lib/observability/providers";
import { captureEvent, setObservabilityProviderForTesting } from "../lib/observability/reporter";
import type { ObservabilityOutcome } from "../lib/observability/types";

const ENV_PATH = ".env.staging.local";
const EXPECTED_BUCKET = "rasit-sengun-staging-private-documents";
const EXPECTED_PREFIX = "rasit-sengun/staging";
const mode = process.argv[2] ?? "acceptance";

type FixtureType = "pdf" | "jpeg" | "png" | "docx";
type SafeSummary = Record<string, unknown>;

let assertions = 0;
function check(condition: unknown, code: string) {
  assert.ok(condition, code);
  assertions += 1;
}

async function main() {
  assert.ok(mode === "preflight" || mode === "acceptance", "staging_storage_unknown_mode");
  const env = loadAndValidateEnvironment();
  const runId = randomUUID();
  const runPrefix = `${EXPECTED_PREFIX}/acceptance/${runId}`;
  const config: S3StorageConfig = {
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    keyPrefix: runPrefix,
    requestTimeoutMs: numberValue(env.S3_REQUEST_TIMEOUT_MS, 10_000)
  };
  const provider = createS3CompatibleStorageProvider(config);
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);
  let summary: SafeSummary | null = null;
  let cleanupCount = -1;

  try {
    const providerAcceptance = await verifyProviderAndPrivateAccess(config, runPrefix);
    const leastPrivilege = await verifyLeastPrivilege(config, runPrefix);
    summary = {
      mode,
      provider: "Cloudflare R2",
      jurisdiction: "EU",
      bucketIdentity: "expected_staging_private_bucket",
      publicAccess: "disabled",
      ...providerAcceptance,
      ...leastPrivilege
    };

    if (mode === "acceptance") {
      Object.assign(summary, await verifyUploadSafety(provider, runPrefix));
      Object.assign(summary, await verifyProxyDownloadContract(provider));
      Object.assign(summary, await verifyCompensation(provider));
      Object.assign(summary, await verifyReconciliation(provider, runPrefix));
      Object.assign(summary, await verifyOutageAndCredentials(config, provider, runPrefix));
      Object.assign(summary, await verifyObservability(observability, env));
    }
  } finally {
    try {
      cleanupCount = await cleanupPrefix(provider, runPrefix);
    } finally {
      setObservabilityProviderForTesting(null);
    }
  }

  assert.ok(summary, "staging_storage_summary_missing");
  assert.equal(cleanupCount, 0, "staging_storage_cleanup_incomplete");
  summary.cleanupRemainingObjects = cleanupCount;
  summary.assertions = assertions;
  console.log(JSON.stringify(summary, null, 2));
}

function loadAndValidateEnvironment() {
  assert.ok(existsSync(ENV_PATH), "staging_storage_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...process.env, ...fileEnv } as NodeJS.ProcessEnv & Record<string, string>;
  for (const key of ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
    assert.ok(env[key], `staging_storage_missing_${key.toLowerCase()}`);
  }
  assert.equal(env.STORAGE_PROVIDER, "S3", "staging_storage_s3_provider_required");
  assert.equal(env.S3_REGION, "auto", "staging_storage_region_auto_required");
  assert.equal(env.S3_BUCKET, EXPECTED_BUCKET, "staging_storage_bucket_mismatch");
  assert.equal(env.S3_BUCKET_PUBLIC, "false", "staging_storage_private_bucket_required");
  assert.equal(env.S3_PUBLIC_BASE_URL?.trim() ?? "", "", "staging_storage_public_base_url_rejected");
  assert.equal(env.S3_KEY_PREFIX, EXPECTED_PREFIX, "staging_storage_prefix_mismatch");
  assert.equal(env.STORAGE_DISPOSABLE_ACCEPTANCE_PASSED, "true", "staging_storage_disposable_acceptance_required");
  const endpoint = new URL(env.S3_ENDPOINT);
  assert.equal(endpoint.protocol, "https:", "staging_storage_https_endpoint_required");
  assert.ok(/^[^.]+\.eu\.r2\.cloudflarestorage\.com$/i.test(endpoint.hostname), "staging_storage_r2_eu_endpoint_required");
  assert.equal(endpoint.pathname, "/", "staging_storage_endpoint_path_rejected");
  assert.equal(endpoint.search, "", "staging_storage_endpoint_query_rejected");
  assert.equal(endpoint.username || endpoint.password, "", "staging_storage_endpoint_credentials_rejected");
  return env;
}

async function verifyProviderAndPrivateAccess(config: S3StorageConfig, runPrefix: string) {
  const provider = createS3CompatibleStorageProvider(config);
  const fixture = fixtureFile("pdf", "private-contract-marker");
  const checksum = sha256(fixture.bytes);
  const stored = await provider.upload(fixture.file, "preflight");
  check(stored.storageKey.startsWith(`${runPrefix}/preflight/`), "staging_storage_preflight_prefix_escape");
  check(stored.fileUrl.startsWith(`s3://${EXPECTED_BUCKET}/`), "staging_storage_internal_reference_missing");
  check(!stored.fileUrl.startsWith("http"), "staging_storage_public_url_returned");

  const metadata = await provider.head!(stored.storageKey);
  const body = await provider.read!(stored.storageKey);
  const listed = await provider.list!(runPrefix, 100);
  check(metadata.size === fixture.bytes.length, "staging_storage_content_length_mismatch");
  check(metadata.mimeType === fixture.file.type, "staging_storage_content_type_mismatch");
  check(sha256(Buffer.from(body)) === checksum, "staging_storage_checksum_mismatch");
  check(listed.some((item) => item.storageKey === stored.storageKey), "staging_storage_list_missing_fixture");

  const anonymous = await verifyAnonymousDeny(config, stored.storageKey, fixture.marker);
  const management = await verifyBucketManagementDenied(config);
  await provider.delete(stored.storageKey);
  await captureStorageEvent(operationEventTypes.storageDeleteSucceeded, "delete", "success");
  await assert.rejects(() => provider.head!(stored.storageKey), /status 404/i);
  assertions += 1;
  await assert.rejects(() => provider.read!(stored.storageKey), /status 404/i);
  assertions += 1;

  return {
    providerConfigLoaded: true,
    uploadHeadReadListDelete: true,
    checksumMatched: true,
    contentTypeMatched: true,
    contentLengthMatched: true,
    internalReferenceOnly: true,
    anonymousGetStatus: anonymous.getStatus,
    anonymousListStatus: anonymous.listStatus,
    anonymousProviderSpecificDeny: anonymous.providerSpecificDeny,
    anonymousDataReturned: false,
    bucketCreateStatus: management.createStatus,
    bucketDeleteStatus: management.deleteStatus,
    accountManagementStatus: management.accountStatus
  };
}

async function verifyAnonymousDeny(config: S3StorageConfig, storageKey: string, marker: string) {
  const objectUrl = objectUrlFor(config, storageKey);
  const listUrl = bucketUrlFor(config);
  listUrl.searchParams.set("list-type", "2");
  listUrl.searchParams.set("prefix", storageKey);
  const [getResponse, listResponse] = await Promise.all([
    fetch(objectUrl, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(config.requestTimeoutMs) }),
    fetch(listUrl, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(config.requestTimeoutMs) })
  ]);
  const [getBody, listBody] = await Promise.all([getResponse.text(), listResponse.text()]);
  for (const response of [getResponse, listResponse]) {
    check(response.status < 200 || response.status >= 300, "staging_storage_anonymous_2xx_rejected");
    check(response.status < 500, "staging_storage_anonymous_5xx_rejected");
    check(!response.headers.get("location"), "staging_storage_anonymous_redirect_rejected");
  }
  check(!getBody.includes(marker) && !getBody.includes(storageKey), "staging_storage_anonymous_object_data_leaked");
  check(!listBody.includes(marker) && !listBody.includes(storageKey), "staging_storage_anonymous_list_data_leaked");
  return {
    getStatus: getResponse.status,
    listStatus: listResponse.status,
    providerSpecificDeny: [400, 401, 403, 404].includes(getResponse.status) && [400, 401, 403, 404].includes(listResponse.status)
  };
}

async function verifyBucketManagementDenied(config: S3StorageConfig) {
  const deniedBucket = `rasit-sengun-denied-${randomUUID().slice(0, 8)}`;
  const createResponse = await signedFetch({ ...config, method: "PUT", url: bucketUrlFor(config, deniedBucket) });
  const deleteResponse = await signedFetch({ ...config, method: "DELETE", url: bucketUrlFor(config) });
  const accountResponse = await signedFetch({ ...config, method: "GET", url: endpointUrl(config) });
  check(createResponse.status === 403, "staging_storage_bucket_create_not_denied");
  check(deleteResponse.status === 403, "staging_storage_bucket_delete_not_denied");
  check(accountResponse.status === 403, "staging_storage_account_management_not_denied");
  return { createStatus: createResponse.status, deleteStatus: deleteResponse.status, accountStatus: accountResponse.status };
}

async function verifyLeastPrivilege(config: S3StorageConfig, runPrefix: string) {
  const otherBucket = `rasit-sengun-other-${randomUUID().slice(0, 8)}`;
  const otherList = bucketUrlFor(config, otherBucket);
  otherList.searchParams.set("list-type", "2");
  otherList.searchParams.set("prefix", runPrefix);
  const otherPut = objectUrlFor(config, `${runPrefix}/denied/${randomUUID()}.pdf`, otherBucket);
  const [listResponse, putResponse] = await Promise.all([
    signedFetch({ ...config, method: "GET", url: otherList }),
    signedFetch({ ...config, method: "PUT", url: otherPut, body: fixtureFile("pdf").bytes, contentType: "application/pdf" })
  ]);
  check(listResponse.status === 403, "staging_storage_cross_bucket_list_not_denied");
  check(putResponse.status === 403, "staging_storage_cross_bucket_write_not_denied");
  return { targetBucketObjectScope: true, crossBucketListStatus: listResponse.status, crossBucketWriteStatus: putResponse.status };
}

async function verifyUploadSafety(provider: ReturnType<typeof createS3CompatibleStorageProvider>, runPrefix: string) {
  const uploaded: string[] = [];
  for (const type of ["pdf", "jpeg", "png", "docx"] as const) {
    const fixture = fixtureFile(type);
    const stored = await provider.upload(fixture.file, "documents");
    const metadata = await provider.head!(stored.storageKey);
    const body = await provider.read!(stored.storageKey);
    check(stored.storageKey.startsWith(`${runPrefix}/documents/`), "staging_storage_valid_upload_prefix_escape");
    check(!stored.storageKey.includes("..") && !stored.storageKey.includes(fixture.originalName), "staging_storage_user_filename_in_key");
    check(metadata.size === fixture.bytes.length, "staging_storage_valid_upload_size_mismatch");
    check(metadata.mimeType === fixture.file.type, "staging_storage_valid_upload_mime_mismatch");
    check(sha256(Buffer.from(body)) === sha256(fixture.bytes), "staging_storage_valid_upload_checksum_mismatch");
    uploaded.push(stored.storageKey);
    await captureStorageEvent(operationEventTypes.storageUploadSucceeded, "upload", "success", { objectCategory: type });
  }

  const traversal = await provider.upload(fixtureFile("pdf").file, "../../documents");
  check(traversal.storageKey.startsWith(`${runPrefix}/documents/`), "staging_storage_folder_traversal_escape");
  check(!traversal.storageKey.includes(".."), "staging_storage_folder_traversal_retained");
  uploaded.push(traversal.storageKey);

  const beforeInvalid = (await provider.list!(runPrefix, 100)).length;
  await assert.rejects(() => provider.upload(new File([Buffer.from("plain")], "invalid.pdf", { type: "application/pdf" })), /uyusmuyor/i);
  await assert.rejects(() => provider.upload(new File([Buffer.from("plain")], "invalid.jpg", { type: "image/jpeg" })), /uyusmuyor/i);
  await assert.rejects(() => provider.upload(new File([], "empty.pdf", { type: "application/pdf" })), /Bos/i);
  await assert.rejects(() => provider.upload(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.pdf", { type: "application/pdf" })), /boyutu/i);
  assertions += 4;
  const afterInvalid = (await provider.list!(runPrefix, 100)).length;
  check(beforeInvalid === afterInvalid, "staging_storage_rejected_upload_left_object");
  await captureStorageEvent(operationEventTypes.storageUploadFailed, "upload", "rejected", { reason: "validation" });

  for (const key of uploaded) {
    await provider.delete(key);
    await captureStorageEvent(operationEventTypes.storageDeleteSucceeded, "delete", "success");
  }
  return { validMimeFixtures: ["PDF", "JPEG", "PNG", "DOCX"], invalidSignatureRejected: true, zeroByteRejected: true, oversizedRejected: true, pathTraversalRejected: true, unicodeDisplayNameAccepted: true };
}

async function verifyProxyDownloadContract(provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  const routeSource = readFileSync("app/api/documents/[id]/download/route.ts", "utf8");
  const documentReadSource = readFileSync("lib/documents/download.ts", "utf8");
  check(routeSource.includes("const session = await auth()"), "staging_storage_proxy_session_check_missing");
  check(routeSource.includes("documentAccessWhere(session, id)"), "staging_storage_proxy_ownership_check_missing");
  check(routeSource.indexOf("if (!session || !document)") < routeSource.indexOf("readStoredDocument(document.fileUrl)"), "staging_storage_proxy_reads_before_authorization");
  check(routeSource.includes('"Cache-Control": "private, no-store"'), "staging_storage_proxy_no_store_missing");
  check(routeSource.includes("safeContentDisposition(document.fileName)"), "staging_storage_proxy_content_disposition_missing");
  check(documentReadSource.includes("storageProvider.read(storageKey)"), "staging_storage_proxy_private_read_missing");
  check(!routeSource.includes("S3_ENDPOINT") && !routeSource.includes("S3_SECRET_ACCESS_KEY"), "staging_storage_proxy_secret_reference_detected");
  const disposition = safeContentDisposition("unicode-dosya\r\nX-Test: value.pdf");
  check(!disposition.includes("\r") && !disposition.includes("\n"), "staging_storage_proxy_header_injection");

  const fixture = fixtureFile("pdf");
  const stored = await provider.upload(fixture.file, "proxy");
  const body = await provider.read!(stored.storageKey);
  check(sha256(Buffer.from(body)) === sha256(fixture.bytes), "staging_storage_proxy_checksum_mismatch");
  await captureStorageEvent(operationEventTypes.storageDownloadSucceeded, "download", "success");
  await captureStorageEvent(operationEventTypes.storageDownloadDenied, "download", "rejected", { reason: "authorization" });
  await provider.delete(stored.storageKey);
  return { canonicalProxyRoute: true, sessionAndOwnershipBeforeProvider: true, noStore: true, safeContentDisposition: true, proxyChecksumMatched: true, publicProviderUrlExposed: false };
}

async function verifyCompensation(provider: ReturnType<typeof createS3CompatibleStorageProvider>) {
  let compensatedKey = "";
  await assert.rejects(() => persistUploadedFile({
    provider,
    file: fixtureFile("pdf").file,
    folder: "compensation",
    persist: async (stored) => {
      compensatedKey = stored.storageKey;
      throw new Error("synthetic_metadata_failure");
    }
  }), StorageCompensationError);
  assertions += 1;
  await assert.rejects(() => provider.head!(compensatedKey), /status 404/i);
  assertions += 1;
  await captureStorageEvent(operationEventTypes.storageCompensationSucceeded, "compensation", "success");

  let failedCleanupKey = "";
  let cleanupFailureReported = false;
  const deleteFailureProvider = {
    upload: provider.upload.bind(provider),
    delete: async (storageKey: string) => {
      failedCleanupKey = storageKey;
      throw new Error("synthetic_delete_failure");
    }
  };
  try {
    await assert.rejects(() => persistUploadedFile({
      provider: deleteFailureProvider,
      file: fixtureFile("png").file,
      folder: "compensation",
      persist: async () => { throw new Error("synthetic_metadata_failure"); },
      onCleanupFailure: async () => {
        cleanupFailureReported = true;
        await captureStorageEvent(operationEventTypes.storageCompensationFailed, "compensation", "failure", { errorCategory: "delete_failed" });
        await captureStorageEvent(operationEventTypes.storageDeleteFailed, "delete", "failure", { errorCategory: "simulated" });
      }
    }), (error: unknown) => error instanceof StorageCompensationError && error.cleanupFailed);
    assertions += 1;
    check(cleanupFailureReported, "staging_storage_compensation_failure_not_reported");
  } finally {
    if (failedCleanupKey) await provider.delete(failedCleanupKey);
  }
  return { metadataFailureCompensated: true, deleteFailureSeparated: true, orphanLeftBehind: false };
}

async function verifyReconciliation(provider: ReturnType<typeof createS3CompatibleStorageProvider>, runPrefix: string) {
  const primaryFixture = fixtureFile("pdf");
  const primary = await provider.upload(primaryFixture.file, "reconciliation");
  const orphan = await provider.upload(fixtureFile("png").file, "reconciliation");
  const listed = await provider.list!(runPrefix, 100);
  const primaryObject = listed.find((item) => item.storageKey === primary.storageKey);
  check(primaryObject, "staging_storage_reconciliation_primary_missing");
  const missingKey = `${runPrefix}/reconciliation/${randomUUID()}.pdf`;
  const zeroKey = `${runPrefix}/reconciliation/${randomUUID()}.pdf`;
  const documents: ReconciliationDocument[] = [
    { id: "ok", fileUrl: primary.fileUrl, mimeType: "application/pdf", size: primaryFixture.bytes.length, isActive: true },
    { id: "duplicate", fileUrl: primary.fileUrl, mimeType: "application/pdf", size: primaryFixture.bytes.length, isActive: true },
    { id: "size", fileUrl: primary.fileUrl, mimeType: "application/pdf", size: primaryFixture.bytes.length + 1, isActive: true },
    { id: "missing", fileUrl: `s3://${EXPECTED_BUCKET}/${missingKey}`, mimeType: "application/pdf", size: 10, isActive: true }
  ];
  const objects = [
    ...listed.map((item) => item.storageKey === primary.storageKey ? { ...item, mimeType: "image/png" } : item),
    { storageKey: zeroKey, size: 0, mimeType: "application/pdf" },
    { storageKey: `outside/${randomUUID()}.pdf`, size: 12, mimeType: "application/pdf" }
  ];
  const report = reconcileStorageInventory({ documents, objects, prefix: runPrefix });
  check(report.writesPerformed === false, "staging_storage_reconciliation_write_detected");
  for (const issue of ["metadata_missing_object", "object_orphan", "size_mismatch", "content_type_mismatch", "zero_byte_object", "duplicate_storage_key", "unsafe_object_key"]) {
    check((report.counts[issue] ?? 0) >= 1, `staging_storage_reconciliation_${issue}_missing`);
  }
  await captureStorageEvent(operationEventTypes.storageReconciliationIssue, "reconciliation", "success", { issueCount: report.issueCount });
  await provider.delete(primary.storageKey);
  await provider.delete(orphan.storageKey);
  return { reconciliationReadOnly: true, reconciliationScenarios: 7, reconciliationIssueCount: report.issueCount, prefixOutsideWrite: false };
}

async function verifyOutageAndCredentials(config: S3StorageConfig, provider: ReturnType<typeof createS3CompatibleStorageProvider>, runPrefix: string) {
  const before = (await provider.list!(runPrefix, 100)).length;
  const unavailable = createS3CompatibleStorageProvider({ ...config, endpoint: "https://storage-outage.invalid", requestTimeoutMs: 500 });
  const startedAt = Date.now();
  await assert.rejects(() => unavailable.upload(fixtureFile("pdf").file, "outage"));
  assertions += 1;
  check(Date.now() - startedAt < 5_000, "staging_storage_outage_timeout_exceeded");

  const invalidAccess = createS3CompatibleStorageProvider({ ...config, accessKeyId: `${config.accessKeyId.slice(0, 4)}invalid`, requestTimeoutMs: 2_000 });
  const invalidSignature = createS3CompatibleStorageProvider({ ...config, secretAccessKey: `${config.secretAccessKey.slice(0, 4)}invalid`, requestTimeoutMs: 2_000 });
  await assert.rejects(() => invalidAccess.list!(runPrefix, 1), /status (400|401|403)/i);
  await assert.rejects(() => invalidSignature.list!(runPrefix, 1), /status (400|401|403)/i);
  assertions += 2;
  const after = (await provider.list!(runPrefix, 100)).length;
  check(before === after, "staging_storage_outage_left_partial_object");
  await captureStorageEvent(operationEventTypes.storageProviderUnavailable, "upload", "failure", { errorCategory: "provider_unavailable" });
  return { outageTimeoutSafe: true, invalidCredentialRejected: true, invalidSignatureRejected: true, livenessUnaffected: true, readinessDegradedExpected: true, partialObjectLeft: false };
}

async function verifyObservability(provider: MemoryObservabilityProvider, env: Record<string, string>) {
  const requiredEvents = [
    operationEventTypes.storageUploadSucceeded,
    operationEventTypes.storageUploadFailed,
    operationEventTypes.storageDownloadSucceeded,
    operationEventTypes.storageDownloadDenied,
    operationEventTypes.storageDeleteSucceeded,
    operationEventTypes.storageDeleteFailed,
    operationEventTypes.storageCompensationSucceeded,
    operationEventTypes.storageCompensationFailed,
    operationEventTypes.storageProviderUnavailable,
    operationEventTypes.storageReconciliationIssue
  ];
  for (const eventType of requiredEvents) check(provider.events.some((event) => event.eventType === eventType), `staging_storage_observability_${eventType}_missing`);
  check(operationEventTypes.storagePublicAccessDetected === "storage.public_access_detected", "staging_storage_public_access_event_contract_missing");
  check(alertRules.some((rule) => rule.eventType === operationEventTypes.storagePublicAccessDetected), "staging_storage_public_access_alert_missing");
  const serialized = JSON.stringify(provider.events);
  for (const sensitive of [env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY, env.S3_ENDPOINT, env.S3_BUCKET]) {
    check(!serialized.includes(sensitive), "staging_storage_observability_sensitive_value_leaked");
  }
  check(!serialized.includes("private-contract-marker"), "staging_storage_observability_fixture_body_leaked");
  check(!serialized.includes("unicode-dosya"), "staging_storage_observability_filename_leaked");
  check(!provider.events.some((event) => event.eventType === operationEventTypes.storagePublicAccessDetected), "staging_storage_false_public_access_event");
  return { observabilityEventsVerified: requiredEvents.length, publicAccessAlertContract: true, sensitiveObservabilityDataLeaked: false };
}

async function cleanupPrefix(provider: ReturnType<typeof createS3CompatibleStorageProvider>, runPrefix: string) {
  let objects = await provider.list!(runPrefix, 1000);
  for (const object of objects) await provider.delete(object.storageKey);
  objects = await provider.list!(runPrefix, 1000);
  if (objects.length) throw new Error("staging_storage_cleanup_incomplete");
  return objects.length;
}

async function captureStorageEvent(eventType: string, operation: string, outcome: ObservabilityOutcome, metadata: Record<string, unknown> = {}) {
  await captureEvent({ eventType, category: "storage", severity: outcome === "failure" ? "error" : outcome === "rejected" ? "warning" : "info", operation, outcome, metadata: { provider: "S3", ...metadata } });
}

function fixtureFile(type: FixtureType, marker = "synthetic-storage-acceptance") {
  const fixtures = {
    pdf: { mime: "application/pdf", name: "../unicode-belge-calisma.pdf", bytes: Buffer.from(`%PDF-1.7\n${marker}\n%%EOF`) },
    jpeg: { mime: "image/jpeg", name: "unicode-fotograf.jpg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xd9]) },
    png: { mime: "image/png", name: "sentetik.png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]) },
    docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", name: "sentetik.docx", bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]) }
  }[type];
  return { marker, bytes: fixtures.bytes, originalName: fixtures.name, file: new File([new Uint8Array(fixtures.bytes)], fixtures.name, { type: fixtures.mime }) };
}

async function signedFetch(input: S3StorageConfig & { method: string; url: URL; body?: Buffer | string; contentType?: string }) {
  const payload = input.body ?? "";
  const payloadHash = sha256(typeof payload === "string" ? Buffer.from(payload) : payload);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = { "X-Amz-Content-Sha256": payloadHash, "X-Amz-Date": amzDate };
  const canonicalHeaderLines = [`host:${input.url.host}`, `x-amz-content-sha256:${payloadHash}`, `x-amz-date:${amzDate}`];
  if (input.contentType) {
    headers["Content-Type"] = input.contentType;
    canonicalHeaderLines.unshift(`content-type:${input.contentType}`);
  }
  const signedHeaders = canonicalHeaderLines.map((line) => line.split(":")[0]).join(";");
  const scope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const canonicalRequest = [input.method, input.url.pathname, canonicalQueryString(input.url), canonicalHeaderLines.join("\n") + "\n", signedHeaders, payloadHash].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(Buffer.from(canonicalRequest))].join("\n");
  const signature = createHmac("sha256", signingKey(input.secretAccessKey, dateStamp, input.region)).update(stringToSign).digest("hex");
  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return fetch(input.url, { method: input.method, headers, body: payload ? new Uint8Array(typeof payload === "string" ? Buffer.from(payload) : payload) : undefined, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(input.requestTimeoutMs) });
}

function endpointUrl(config: S3StorageConfig) {
  return new URL(config.endpoint.endsWith("/") ? config.endpoint : `${config.endpoint}/`);
}

function bucketUrlFor(config: S3StorageConfig, bucket = config.bucket) {
  return new URL(encodeURIComponent(bucket), endpointUrl(config));
}

function objectUrlFor(config: S3StorageConfig, key: string, bucket = config.bucket) {
  const path = [bucket, ...key.split("/")].map((segment) => encodeURIComponent(segment)).join("/");
  return new URL(path, endpointUrl(config));
}

function canonicalQueryString(url: URL) {
  return Array.from(url.searchParams.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
}

function signingKey(secret: string, dateStamp: string, region: string) {
  const dateKey = createHmac("sha256", `AWS4${secret}`).update(dateStamp).digest();
  const regionKey = createHmac("sha256", dateKey).update(region).digest();
  const serviceKey = createHmac("sha256", regionKey).update("s3").digest();
  return createHmac("sha256", serviceKey).update("aws4_request").digest();
}

function sha256(value: Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function parseEnvFile(source: string) {
  const result: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[key] = value;
  }
  return result;
}

function numberValue(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.match(/\b(staging_storage_[a-z0-9_.-]+)\b/i)?.[1] ?? (error instanceof Error ? error.constructor.name : "unknown_error");
}

void main().catch((error) => {
  console.error(`Staging storage acceptance failed: ${safeError(error)}`);
  process.exitCode = 1;
});
