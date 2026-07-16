import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import robots from "../app/robots";
import { GET as healthLive } from "../app/api/health/live/route";
import { GET as healthReady } from "../app/api/health/ready/route";
import { classifyRuntimeEnvironment, shouldDisableIndexing } from "../lib/config/runtime-environment";
import { createPrivateBetaReleaseGate } from "../lib/config/release-gate";
import { applySecurityHeaders } from "../lib/security/headers";
import { isSafeRequestId, requestIdHeaderName, resolveRequestId } from "../lib/security/request-id";
import { redactText, redactValue } from "../lib/security/redact";
import { createReadinessSummary } from "../lib/operations/readiness-summary";
import { createMetadata } from "../lib/seo/metadata";
import { proxy } from "../proxy";

const productionEnv = {
  APP_ENV: "production",
  NODE_ENV: "production",
  VERCEL_ENV: "production",
  NEXT_PUBLIC_SITE_URL: "https://rasitsengun.av.tr",
  DATABASE_URL: "postgresql://app:secret@db.example.test:5432/app",
  DIRECT_URL: "postgresql://migration:secret@db.example.test:5432/app",
  AUTH_SECRET: "a-long-random-production-secret-value-2026",
  PRESENTATION_MODE: "false",
  STORAGE_PROVIDER: "S3",
  S3_BUCKET_PUBLIC: "false",
  S3_ENDPOINT: "https://storage.example.test",
  S3_REGION: "auto",
  S3_BUCKET: "private-bucket-name",
  S3_ACCESS_KEY_ID: "access",
  S3_SECRET_ACCESS_KEY: "secret",
  MAIL_PROVIDER: "SMTP",
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_SECURE: "false",
  SMTP_REQUIRE_TLS: "true",
  SMTP_USER: "mailer",
  SMTP_PASSWORD: "secret",
  MAIL_FROM_ADDRESS: "info@rasitsengun.av.tr",
  RATE_LIMIT_PROVIDER: "upstash",
  UPSTASH_REDIS_REST_URL: "https://offline-release-fixture.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "offline-release-token",
  RATE_LIMIT_HASH_SECRET: "rate-limit-production-secret-2026",
  RATE_LIMIT_TRUST_PROXY: "true",
  RATE_LIMIT_DRY_RUN: "false",
  SEMANTIC_RETRIEVAL_ENABLED: "false",
  RETRIEVAL_MODE: "lexical"
} satisfies Record<string, string>;

let assertions = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  const previous = snapshotEnv();
  try {
    await verifyHeaders();
    await verifyRobotsAndMetadata();
    await verifyHealth();
    await verifyRequestIdAndRedaction();
    await verifyReleaseGate();
    await verifyProxySecurity();
    console.log(`Release readiness tests passed (${assertions} checks).`);
  } finally {
    restoreEnv(previous);
  }
}

async function verifyHeaders() {
  const productionHeaders = new Headers();
  applySecurityHeaders(productionHeaders, { pathname: "/", requestId: "release-test-001", env: productionEnv });
  check(productionHeaders.get("strict-transport-security") === "max-age=15552000", "Production HSTS must be enabled with a conservative max-age.");
  check(productionHeaders.get("x-content-type-options") === "nosniff", "nosniff must be present.");
  check(productionHeaders.get("x-frame-options") === "DENY", "Clickjacking X-Frame-Options must be present.");
  check(productionHeaders.get("content-security-policy")?.includes("frame-ancestors 'none'"), "CSP frame-ancestors must deny framing.");
  check(productionHeaders.get("content-security-policy")?.includes("object-src 'none'"), "CSP object-src must deny plugins.");
  check(productionHeaders.get("content-security-policy")?.includes("base-uri 'self'"), "CSP base-uri protection must be present.");
  check(!productionHeaders.get("content-security-policy")?.includes("unsafe-eval"), "Production CSP must not allow unsafe-eval.");

  const localHeaders = new Headers();
  applySecurityHeaders(localHeaders, { pathname: "/", requestId: "release-test-002", env: { NODE_ENV: "development", APP_ENV: "local" } });
  check(!localHeaders.has("strict-transport-security"), "Local HSTS must not be emitted.");
  check(!localHeaders.has("cache-control"), "Public route must not receive global no-store.");

  const apiHeaders = new Headers();
  applySecurityHeaders(apiHeaders, { pathname: "/api/login", requestId: "release-test-003", env: productionEnv });
  check(apiHeaders.get("cache-control") === "no-store", "API responses must be no-store.");
  check(apiHeaders.get("x-robots-tag")?.includes("noindex"), "API responses must be noindex.");

  const privateHeaders = new Headers();
  applySecurityHeaders(privateHeaders, { pathname: "/admin", requestId: "release-test-004", env: productionEnv });
  check(privateHeaders.get("cache-control") === "no-store", "Private admin response must be no-store.");
  check(privateHeaders.get("x-robots-tag")?.includes("noindex"), "Admin route must be noindex.");
}

async function verifyRobotsAndMetadata() {
  Object.assign(process.env, { APP_ENV: "preview", VERCEL_ENV: "preview", NODE_ENV: "production" });
  check(classifyRuntimeEnvironment() === "preview", "Preview environment must be classified.");
  check(shouldDisableIndexing() === true, "Preview must disable indexing.");
  const previewRobots = robots();
  check(JSON.stringify(previewRobots).includes("\"disallow\":\"/\""), "Preview robots must disallow all crawling.");

  Object.assign(process.env, { APP_ENV: "staging", VERCEL_ENV: "staging" });
  check(classifyRuntimeEnvironment() === "staging", "Staging environment must be classified.");
  check(shouldDisableIndexing() === true, "Staging must disable indexing.");

  Object.assign(process.env, productionEnv);
  check(classifyRuntimeEnvironment() === "production", "Production environment must be classified.");
  check(shouldDisableIndexing() === false, "Production public pages may be indexable.");
  const productionRobots = robots();
  check(JSON.stringify(productionRobots).includes("/admin"), "Production robots must disallow admin.");
  check(JSON.stringify(productionRobots).includes("/panel"), "Production robots must disallow panel.");
  const metadata = createMetadata({ title: "Test", description: "Test", path: "/test" });
  check(metadata.robots === undefined, "Production public metadata must not force noindex.");
  const noindexMetadata = createMetadata({ title: "Admin", description: "Admin", path: "/admin", noIndex: true });
  check(JSON.stringify(noindexMetadata.robots).includes("false"), "Explicit noIndex metadata must remain available.");
}

async function verifyHealth() {
  Object.assign(process.env, productionEnv);
  const live = await healthLive();
  check(live.status === 200, "Liveness endpoint must respond.");
  check(!JSON.stringify(await live.json()).includes("DATABASE_URL"), "Liveness must not expose config.");

  const ready = await healthReady();
  const readyText = JSON.stringify(await ready.json());
  check(ready.status === 200, "Readiness endpoint must respond.");
  check(!readyText.includes("postgresql://"), "Readiness must not expose database URL.");
  check(!readyText.includes("secret"), "Readiness must not expose secrets.");
  const summary = createReadinessSummary({ ...productionEnv, DATABASE_URL: "postgresql://user:secret@db.example.test/app" });
  check(JSON.stringify(summary).includes("databaseConfigured"), "Readiness summary must expose only booleans and statuses.");
  check(!JSON.stringify(summary).includes("user:secret"), "Readiness summary must redact connection details by omission.");
}

function verifyRequestIdAndRedaction() {
  check(isSafeRequestId(resolveRequestId("safe-request_2026")) === true, "Safe inbound request ID should be accepted.");
  check(resolveRequestId("x".repeat(200)).length <= 64, "Oversized inbound request ID should be replaced.");
  check(isSafeRequestId("bad id with spaces") === false, "Unsafe request ID format must be rejected.");

  const redactedText = redactText("Authorization: Bearer abc.def phone 0532 669 20 91 mail info@example.com postgresql://u:p@db/app");
  check(!redactedText.includes("abc.def"), "Authorization header must be redacted.");
  check(!redactedText.includes("0532 669 20 91"), "Phone must be masked.");
  check(!redactedText.includes("info@example.com"), "Email must be masked.");
  check(!redactedText.includes("u:p@db"), "Database URL credentials must be masked.");

  const redactedObject = redactValue({ cookie: "session=abc", nested: { SMTP_PASSWORD: "secret" }, route: "/admin" });
  const serialized = JSON.stringify(redactedObject);
  check(!serialized.includes("session=abc") && !serialized.includes("secret"), "Cookie and password fields must be redacted.");
  check(serialized.includes("/admin"), "Non-sensitive operational fields should remain useful.");
}

function verifyReleaseGate() {
  const gate = createPrivateBetaReleaseGate({ ...productionEnv, STORAGE_PROVIDER: "LOCAL", MAIL_PROVIDER: "MOCK" });
  check(gate.overall === "blocked", "Release gate must keep real blockers blocked.");
  check(gate.items.some((item) => item.area === "Database" && item.status === "blocked"), "Staging PostgreSQL gap must remain blocked.");
  check(gate.items.some((item) => item.area === "SaaS" && item.status === "deferred"), "SaaS must remain deferred.");
  check(gate.items.some((item) => item.area === "KVKK" && item.status === "blocked"), "KVKK legal approval must remain blocked.");
  check(gate.items.some((item) => item.area === "Rate limiting" && item.status === "ready_with_configuration"), "Rate limiting must be ready with configuration until real distributed provider smoke passes.");
  check(gate.items.some((item) => item.area === "Production rate limiting" && item.status === "blocked"), "Production rate limiting must remain a separate blocker.");

  const acceptedRateLimit = createPrivateBetaReleaseGate({ ...productionEnv, RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED: "true" });
  check(acceptedRateLimit.items.some((item) => item.area === "Rate limiting" && item.status === "pass"), "Real staging distributed acceptance must pass the staging rate-limit gate.");
  check(acceptedRateLimit.items.some((item) => item.area === "Production rate limiting" && item.status === "blocked"), "Staging acceptance must not pass production rate limiting.");
  const acceptedWithoutProxyContract = createPrivateBetaReleaseGate({ ...productionEnv, RATE_LIMIT_TRUST_PROXY: "false", RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED: "true" });
  check(acceptedWithoutProxyContract.items.some((item) => item.area === "Rate limiting" && item.status === "pass"), "Staging provider acceptance must remain separate from the production proxy contract.");
  check(acceptedWithoutProxyContract.items.some((item) => item.area === "Production rate limiting" && item.status === "blocked"), "Missing production proxy acceptance must not unblock production rate limiting.");

  const stagingAccepted = createPrivateBetaReleaseGate({
    ...productionEnv,
    STAGING_POSTGRES_ACCEPTANCE_PASSED: "true",
    STAGING_POSTGRES_BACKUP_RESTORE_PASSED: "true"
  });
  check(stagingAccepted.items.some((item) => item.area === "Database" && item.status === "pass"), "Accepted staging PostgreSQL must pass its database gate.");
  check(stagingAccepted.items.some((item) => item.area === "Migrations" && item.status === "pass"), "Accepted staging migrations must pass their gate.");
  check(stagingAccepted.items.some((item) => item.area === "Backup/restore" && item.status === "pass"), "Accepted staging dump/restore must pass its gate.");
  check(stagingAccepted.items.some((item) => item.area === "Production database" && item.status === "blocked"), "Production database must remain a separate blocker.");
  check(stagingAccepted.items.some((item) => item.area === "Production backup/PITR" && item.status === "blocked"), "Production PITR must remain a separate blocker.");

  const stagingStorageAccepted = createPrivateBetaReleaseGate({
    ...productionEnv,
    STORAGE_DISPOSABLE_ACCEPTANCE_PASSED: "true",
    STAGING_STORAGE_ACCEPTANCE_PASSED: "true"
  });
  check(stagingStorageAccepted.items.some((item) => item.area === "Storage" && item.status === "pass"), "Accepted real staging storage must pass its storage gate.");
  check(stagingStorageAccepted.items.some((item) => item.area === "Production storage" && item.status === "blocked"), "Production storage must remain a separate blocker.");
  check(stagingStorageAccepted.items.some((item) => item.area === "Storage lifecycle/versioning" && item.status === "blocked"), "Production storage lifecycle must remain blocked.");
  check(stagingStorageAccepted.items.some((item) => item.area === "Storage backup/export" && item.status === "blocked"), "Production storage backup/export must remain blocked.");

  const staleStorageAcceptance = createPrivateBetaReleaseGate({
    ...productionEnv,
    STORAGE_PROVIDER: "LOCAL",
    STORAGE_DISPOSABLE_ACCEPTANCE_PASSED: "true",
    STAGING_STORAGE_ACCEPTANCE_PASSED: "true"
  });
  check(!staleStorageAcceptance.items.some((item) => item.area === "Storage" && item.status === "pass"), "A stale acceptance flag must not pass LOCAL or misconfigured storage.");
}

async function verifyProxySecurity() {
  Object.assign(process.env, { APP_ENV: "production", NODE_ENV: "production", PRESENTATION_MODE: "false", AUTH_SECRET: "a-long-random-production-secret-value-2026" });
  const publicResponse = await proxy(new NextRequest("https://rasitsengun.av.tr/"));
  check(publicResponse.headers.get(requestIdHeaderName) !== null, "Proxy must attach response request ID.");
  check(publicResponse.headers.get("x-content-type-options") === "nosniff", "Proxy must attach security headers.");
  check(!publicResponse.headers.has("cache-control"), "Proxy must not no-store public pages.");

  const badRequestIdResponse = await proxy(new NextRequest("https://rasitsengun.av.tr/", { headers: { [requestIdHeaderName]: "x".repeat(200) } }));
  check(isSafeRequestId(badRequestIdResponse.headers.get(requestIdHeaderName)), "Proxy must replace unsafe inbound request ID.");

  const adminResponse = await proxy(new NextRequest("https://rasitsengun.av.tr/admin"));
  check(adminResponse.headers.get("cache-control") === "no-store", "Proxy must no-store protected redirects.");
  check(adminResponse.headers.get("x-robots-tag")?.includes("noindex"), "Proxy must noindex protected routes.");
}

function snapshotEnv() {
  return { ...process.env };
}

function restoreEnv(snapshot: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in snapshot)) delete process.env[key];
  }
  Object.assign(process.env, snapshot);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Release readiness tests failed.");
  process.exitCode = 1;
});
