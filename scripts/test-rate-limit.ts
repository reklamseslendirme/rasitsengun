import assert from "node:assert/strict";
import { getRateLimitConfig } from "../lib/rate-limit/config";
import { getClientIp, parseSingleIp } from "../lib/rate-limit/client-ip";
import { buildRateLimitKey } from "../lib/rate-limit/keys";
import { createMemoryRateLimitProvider } from "../lib/rate-limit/memory-provider";
import { getRateLimitPolicy, rateLimitPolicies } from "../lib/rate-limit/policies";

let assertions = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  await verifyMemoryProvider();
  verifyProviderConfig();
  verifyKeys();
  verifyClientIp();
  verifyPolicies();
  console.log(`Rate-limit tests passed (${assertions} checks).`);
}

async function verifyMemoryProvider() {
  let now = Date.parse("2026-07-15T12:00:00Z");
  const provider = createMemoryRateLimitProvider(() => now);
  const policy = { ...getRateLimitPolicy("login"), limit: 2, windowSeconds: 10 };
  const first = await provider.check({ key: "hashed-key", policy, now: new Date(now) });
  check(first.allowed, "Memory provider must allow first request.");
  check(first.remaining === 1, "Remaining must decrease.");
  const second = await provider.check({ key: "hashed-key", policy, now: new Date(now + 1000) });
  check(second.allowed && second.remaining === 0, "Second request must consume last token.");
  const third = await provider.check({ key: "hashed-key", policy, now: new Date(now + 2000) });
  check(!third.allowed, "Memory provider must reject after limit.");
  check(third.retryAfterSeconds > 0 && third.retryAfterSeconds <= 10, "Retry-after must fit window.");
  const other = await provider.check({ key: "other-key", policy, now: new Date(now + 2000) });
  check(other.allowed, "Different keys must not affect each other.");
  now += 11_000;
  const reset = await provider.check({ key: "hashed-key", policy, now: new Date(now) });
  check(reset.allowed && reset.remaining === 1, "Window end must reset bucket.");
  provider.resetForTesting?.();
  const afterReset = await provider.check({ key: "hashed-key", policy, now: new Date(now) });
  check(afterReset.allowed, "Test reset must clear state.");
}

function verifyProviderConfig() {
  check(getRateLimitConfig({ APP_ENV: "local", NODE_ENV: "development", RATE_LIMIT_PROVIDER: "memory" }).effectiveProvider === "memory", "Local may use memory provider.");
  check(getRateLimitConfig({ APP_ENV: "test", NODE_ENV: "test", RATE_LIMIT_PROVIDER: "memory" }).effectiveProvider === "memory", "Test may use memory provider.");
  const productionMemory = getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "memory" });
  check(productionMemory.effectiveProvider === "unconfigured", "Production must not silently use memory provider.");
  check(productionMemory.issues.includes("memory_provider_not_allowed"), "Production memory issue must be explicit.");
  const productionNoop = getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "noop" });
  check(productionNoop.effectiveProvider === "unconfigured", "Production must not use noop provider.");
  const stagingUpstash = getRateLimitConfig({
    APP_ENV: "staging",
    NODE_ENV: "production",
    RATE_LIMIT_PROVIDER: "upstash",
    UPSTASH_REDIS_REST_URL: "https://offline-fixture.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "offline-token",
    RATE_LIMIT_HASH_SECRET: "staging-hash-secret",
    RATE_LIMIT_TRUST_PROXY: "true"
  });
  check(stagingUpstash.effectiveProvider === "upstash" && stagingUpstash.configured && stagingUpstash.distributed, "Valid staging Upstash config must select distributed provider.");
  check(stagingUpstash.distributedAcceptancePassed === false, "Offline provider config must not imply real distributed acceptance.");
  check(getRateLimitConfig({ APP_ENV: "staging", RATE_LIMIT_PROVIDER: "upstash", UPSTASH_REDIS_REST_TOKEN: "x" }).issues.includes("upstash_url_missing"), "Missing Upstash URL must fail config.");
  check(getRateLimitConfig({ APP_ENV: "staging", RATE_LIMIT_PROVIDER: "upstash", UPSTASH_REDIS_REST_URL: "https://offline-fixture.upstash.io" }).issues.includes("upstash_token_missing"), "Missing Upstash token must fail config.");
  check(getRateLimitConfig({ APP_ENV: "staging", RATE_LIMIT_PROVIDER: "upstash", UPSTASH_REDIS_REST_URL: "http://offline-fixture.upstash.io", UPSTASH_REDIS_REST_TOKEN: "x" }).issues.includes("upstash_url_https_required"), "Upstash URL must require HTTPS.");
  check(getRateLimitConfig({ APP_ENV: "staging", RATE_LIMIT_PROVIDER: "upstash", UPSTASH_REDIS_REST_URL: "https://user:pass@offline-fixture.upstash.io", UPSTASH_REDIS_REST_TOKEN: "x" }).issues.includes("upstash_url_credentials_rejected"), "Upstash URL must reject embedded credentials.");
  const dryRun = getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "memory", RATE_LIMIT_DRY_RUN: "true" });
  check(dryRun.issues.includes("rate_limit_dry_run_enabled"), "Production dry-run must not pass readiness.");
  const secret = getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "memory", RATE_LIMIT_HASH_SECRET: "" });
  check(secret.issues.includes("rate_limit_hash_secret_missing"), "Production hash secret must be required.");
}

function verifyKeys() {
  const policy = getRateLimitPolicy("login");
  const envA = { APP_ENV: "local", NODE_ENV: "development", RATE_LIMIT_HASH_SECRET: "secret-a", RATE_LIMIT_PREFIX: "test" };
  const envB = { ...envA, RATE_LIMIT_HASH_SECRET: "secret-b" };
  const keyA = buildRateLimitKey({ policy, parts: { ip: "192.0.2.10", email: "person@example.test", phone: "0500 000 00 01" }, env: envA });
  const keyA2 = buildRateLimitKey({ policy, parts: { ip: "192.0.2.10", email: "person@example.test", phone: "0500 000 00 01" }, env: envA });
  const keyB = buildRateLimitKey({ policy, parts: { ip: "192.0.2.10", email: "person@example.test", phone: "0500 000 00 01" }, env: envB });
  check(keyA === keyA2, "HMAC keys must be deterministic.");
  check(keyA !== keyB, "Different secrets must produce different keys.");
  check(!keyA.includes("192.0.2.10"), "Raw IP must not appear in key.");
  check(!keyA.includes("person@example.test"), "Raw email must not appear in key.");
  check(!keyA.includes("0500"), "Raw phone must not appear in key.");
  check(keyA.length <= 180, "Canonical rate-limit key must remain bounded.");
}

function verifyClientIp() {
  check(parseSingleIp("203.0.113.7") === "203.0.113.7", "Valid IPv4 must parse.");
  check(parseSingleIp("[2001:db8::1]:443") === "2001:db8::1", "Valid IPv6 with port must parse.");
  check(parseSingleIp("not an ip") === null, "Invalid IP must be rejected.");
  const untrusted = getClientIp(new Headers({ "x-forwarded-for": "203.0.113.7" }), { APP_ENV: "local", NODE_ENV: "development", RATE_LIMIT_TRUST_PROXY: "false" });
  check(untrusted.ip === "unknown" && untrusted.reason === "untrusted_proxy", "Forwarded header must be ignored without trust.");
  const trusted = getClientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 198.51.100.1" }), { APP_ENV: "local", NODE_ENV: "development", RATE_LIMIT_TRUST_PROXY: "true" });
  check(trusted.ip === "203.0.113.7" && trusted.source === "forwarded", "Trusted proxy chain must resolve first client IP.");
  const unsafe = getClientIp(new Headers({ "x-forwarded-for": "x".repeat(300) }), { APP_ENV: "local", NODE_ENV: "development", RATE_LIMIT_TRUST_PROXY: "true" });
  check(unsafe.ip === "unknown" && unsafe.valid === false, "Oversized forwarded header must be rejected.");
}

function verifyPolicies() {
  check(rateLimitPolicies.length >= 9, "Policy catalog must cover initial critical flows.");
  check(getRateLimitPolicy("login").failMode === "fail_closed", "Login must fail closed.");
  check(getRateLimitPolicy("document_upload").failMode === "fail_closed", "Upload must fail closed.");
  check(getRateLimitPolicy("ai_assistant").failMode === "fail_closed", "AI must fail closed.");
  check(getRateLimitPolicy("contact_form").failMode === "fail_open_with_event", "Public contact may fail open with event.");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Rate-limit tests failed.");
  process.exitCode = 1;
});
