import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { Redis } from "@upstash/redis";
import { createPrivateBetaReleaseGate } from "../lib/config/release-gate";
import { MemoryObservabilityProvider } from "../lib/observability/providers";
import { setObservabilityProviderForTesting } from "../lib/observability/reporter";
import { securityEventTypes } from "../lib/observability/events";
import { getRateLimitConfig } from "../lib/rate-limit/config";
import { buildRateLimitKey } from "../lib/rate-limit/keys";
import { enforceRateLimit } from "../lib/rate-limit/limiter";
import { getRateLimitPolicy } from "../lib/rate-limit/policies";
import { setRateLimitProviderForTesting } from "../lib/rate-limit/provider";
import { createUnconfiguredRateLimitProvider } from "../lib/rate-limit/unconfigured-provider";
import { createUpstashRateLimitProvider, type UpstashEvalClient } from "../lib/rate-limit/upstash-provider";
import type { RateLimitPolicy, RateLimitProvider } from "../lib/rate-limit/types";

const ENV_PATH = ".env.staging.local";
const EXPECTED_PROVIDER = "upstash";
const EXPECTED_PREFIX = "rasitsengun";
const EXPECTED_RESOURCE = "rasit-sengun-staging-rate-limit";
const mode = process.argv[2] ?? "acceptance";

type AcceptanceEnvironment = Record<string, string | undefined> & {
  UPSTASH_REDIS_REST_URL: string;
  UPSTASH_REDIS_REST_TOKEN: string;
  RATE_LIMIT_HASH_SECRET: string;
};

let assertions = 0;

function check(condition: unknown, code: string) {
  assert.ok(condition, code);
  assertions += 1;
}

async function main() {
  check(mode === "preflight" || mode === "acceptance", "staging_rate_limit_unknown_mode");
  const env = loadAndValidateEnvironment();
  const client = createRedisClient(env);
  const ping = await verifyPing(client);

  if (mode === "preflight") {
    console.log(JSON.stringify({
      mode,
      resource: EXPECTED_RESOURCE,
      resourceIdentity: "manually_verified_endpoint_token_contract",
      provider: "configured",
      prefix: "configured",
      hashSecret: "configured_secure",
      timeout: "configured",
      restUrl: "configured_https_upstash",
      restToken: "configured_non_placeholder",
      acceptanceFlag: "false",
      gitIgnore: "pass",
      ping,
      assertions
    }, null, 2));
    return;
  }

  const runId = randomUUID();
  const trackedKeys = new Set<string>();
  let summary: Record<string, unknown> | null = null;
  let cleanupRemaining = -1;

  try {
    const provider = createProvider(env);
    const atomic = await verifyAtomicCounter(client, provider, env, runId, trackedKeys);
    const concurrency = await verifyConcurrency(client, provider, env, runId, trackedKeys);
    const isolation = await verifyIsolation(provider, env, runId, trackedKeys);
    const failurePaths = await verifyFailurePaths(client, provider, env, runId, trackedKeys);
    const gate = createPrivateBetaReleaseGate(env);
    const rateLimitGate = gate.items.find((item) => item.area === "Rate limiting");
    const productionGate = gate.items.find((item) => item.area === "Production rate limiting");

    summary = {
      mode,
      resource: EXPECTED_RESOURCE,
      resourceIdentity: "manually_verified_endpoint_token_contract",
      environment: "staging",
      plan: "free",
      region: "eu-central-1",
      transport: "REST_TLS",
      provider: "upstash",
      ping,
      atomic,
      concurrency,
      isolation,
      failurePaths,
      acceptanceFlag: env.RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED === "true",
      stagingRateLimitGate: rateLimitGate?.status ?? "missing",
      productionRateLimitGate: productionGate?.status ?? "missing"
    };
  } finally {
    try {
      cleanupRemaining = await cleanupExactKeys(client, trackedKeys);
    } finally {
      setRateLimitProviderForTesting(null);
      setObservabilityProviderForTesting(null);
    }
  }

  check(summary, "staging_rate_limit_summary_missing");
  check(cleanupRemaining === 0, "staging_rate_limit_cleanup_incomplete");
  summary.cleanupRemainingKeys = cleanupRemaining;
  summary.assertions = assertions;
  console.log(JSON.stringify(summary, null, 2));
}

function loadAndValidateEnvironment(): AcceptanceEnvironment {
  check(existsSync(ENV_PATH), "staging_rate_limit_env_missing");
  const ignore = spawnSync("git", ["check-ignore", "--quiet", ENV_PATH], { cwd: process.cwd(), stdio: "ignore" });
  check(ignore.status === 0, "staging_rate_limit_env_not_ignored");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env: Record<string, string | undefined> = { ...process.env, ...fileEnv, APP_ENV: "staging", NODE_ENV: "production" };
  check(env.RATE_LIMIT_PROVIDER?.trim().toLowerCase() === EXPECTED_PROVIDER, "staging_rate_limit_provider_required");
  check(env.RATE_LIMIT_PREFIX?.trim() === EXPECTED_PREFIX, "staging_rate_limit_prefix_mismatch");
  check(env.RATE_LIMIT_DRY_RUN === "false", "staging_rate_limit_dry_run_must_be_false");
  check(env.RATE_LIMIT_PROVIDER_TIMEOUT_MS === "1000", "staging_rate_limit_timeout_mismatch");
  check(env.RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED === "false" || (mode === "acceptance" && env.RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED === "true"), "staging_rate_limit_acceptance_flag_invalid");

  const hashSecret = required(env, "RATE_LIMIT_HASH_SECRET");
  const restUrl = required(env, "UPSTASH_REDIS_REST_URL");
  const restToken = required(env, "UPSTASH_REDIS_REST_TOKEN");
  check(hashSecret.length >= 32 && !isPlaceholder(hashSecret), "staging_rate_limit_hash_secret_weak");
  check(!isPlaceholder(restToken), "staging_rate_limit_token_placeholder");
  const url = new URL(restUrl);
  check(url.protocol === "https:", "staging_rate_limit_https_required");
  check(url.username === "" && url.password === "", "staging_rate_limit_url_credentials_rejected");
  check(url.search === "" && url.hash === "", "staging_rate_limit_url_query_rejected");
  check(url.pathname === "/", "staging_rate_limit_url_path_rejected");
  check(url.port === "" || url.port === "443", "staging_rate_limit_url_port_rejected");
  check(url.hostname.toLowerCase().endsWith(".upstash.io"), "staging_rate_limit_host_rejected");

  const config = getRateLimitConfig(env);
  check(config.effectiveProvider === "upstash" && config.configured && config.distributed, "staging_rate_limit_config_invalid");
  check(config.hashSecretConfigured, "staging_rate_limit_hash_secret_unconfigured");
  check(config.providerTimeoutMs === 1_000, "staging_rate_limit_timeout_contract_invalid");
  check(config.upstashUrl === url.origin && config.upstashToken === restToken, "staging_rate_limit_provider_contract_invalid");
  return { ...env, UPSTASH_REDIS_REST_URL: restUrl, UPSTASH_REDIS_REST_TOKEN: restToken, RATE_LIMIT_HASH_SECRET: hashSecret };
}

function createRedisClient(env: AcceptanceEnvironment) {
  return new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
    retry: { retries: 0 },
    signal: () => AbortSignal.timeout(1_000),
    enableTelemetry: false,
    latencyLogging: false
  });
}

function createProvider(env: AcceptanceEnvironment) {
  return createUpstashRateLimitProvider({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
    timeoutMs: 1_000
  });
}

async function verifyPing(client: Redis) {
  const response = await client.ping();
  check(response === "PONG", "staging_rate_limit_ping_failed");
  return { status: "pass", tls: true, credentialAccepted: true, responseValid: true, timeoutBounded: true };
}

async function verifyAtomicCounter(client: Redis, provider: RateLimitProvider, env: AcceptanceEnvironment, runId: string, trackedKeys: Set<string>) {
  const policy: RateLimitPolicy = { ...getRateLimitPolicy("login"), limit: 3, windowSeconds: 30 };
  const key = acceptanceKey(policy, runId, "acceptance-subject-a", env);
  trackedKeys.add(key);
  const first = await provider.check({ key, policy });
  const ttlFirst = await client.ttl(key);
  const second = await provider.check({ key, policy });
  const ttlSecond = await client.ttl(key);
  const third = await provider.check({ key, policy });
  const denied = await provider.check({ key, policy });
  const count = await client.get<number>(key);
  check(first.allowed && first.remaining === 2, "staging_rate_limit_first_request_invalid");
  check(second.allowed && second.remaining === 1, "staging_rate_limit_second_request_invalid");
  check(third.allowed && third.remaining === 0, "staging_rate_limit_limit_request_invalid");
  check(!denied.allowed && denied.reason === "limit_exceeded" && denied.remaining === 0, "staging_rate_limit_denial_invalid");
  check(count === 4, "staging_rate_limit_counter_mismatch");
  check(ttlFirst > 0 && ttlFirst <= policy.windowSeconds, "staging_rate_limit_ttl_missing");
  check(ttlSecond > 0 && ttlSecond <= ttlFirst, "staging_rate_limit_ttl_extended");
  check(denied.retryAfterSeconds > 0 && denied.retryAfterSeconds <= policy.windowSeconds, "staging_rate_limit_retry_after_invalid");
  check(denied.resetAt.getTime() > Date.now(), "staging_rate_limit_reset_invalid");

  const expiryPolicy: RateLimitPolicy = { ...policy, windowSeconds: 2 };
  const expiryKey = acceptanceKey(expiryPolicy, runId, "acceptance-expiry-subject", env);
  trackedKeys.add(expiryKey);
  const beforeExpiry = await provider.check({ key: expiryKey, policy: expiryPolicy });
  check(beforeExpiry.allowed && await client.ttl(expiryKey) > 0, "staging_rate_limit_expiry_fixture_invalid");
  await sleep(2_300);
  const afterExpiry = await provider.check({ key: expiryKey, policy: expiryPolicy });
  check(afterExpiry.allowed && afterExpiry.remaining === 2, "staging_rate_limit_window_did_not_reset");
  return { eval: "pass", counter: count, ttlPositive: true, ttlNotExtended: true, limitDenial: true, expiryReset: true, resultContract: true };
}

async function verifyConcurrency(client: Redis, provider: RateLimitProvider, env: AcceptanceEnvironment, runId: string, trackedKeys: Set<string>) {
  const policy: RateLimitPolicy = { ...getRateLimitPolicy("login"), limit: 7, windowSeconds: 30 };
  const key = acceptanceKey(policy, runId, "acceptance-parallel-subject", env);
  trackedKeys.add(key);
  const results = await Promise.all(Array.from({ length: 15 }, () => provider.check({ key, policy })));
  const allowed = results.filter((result) => result.allowed).length;
  const denied = results.length - allowed;
  const count = await client.get<number>(key);
  const ttl = await client.ttl(key);
  check(allowed === policy.limit, "staging_rate_limit_parallel_allowed_mismatch");
  check(denied === 8, "staging_rate_limit_parallel_denied_mismatch");
  check(count === 15, "staging_rate_limit_parallel_lost_update");
  check(ttl > 0 && ttl <= policy.windowSeconds, "staging_rate_limit_parallel_ttl_missing");
  check(results.every((result) => result.remaining >= 0), "staging_rate_limit_parallel_remaining_negative");
  return { requests: results.length, allowed, denied, counter: count, lostUpdates: false, ttlPositive: true, retries: 0 };
}

async function verifyIsolation(provider: RateLimitProvider, env: AcceptanceEnvironment, runId: string, trackedKeys: Set<string>) {
  const login = getRateLimitPolicy("login");
  const contact = getRateLimitPolicy("contact_form");
  const subjectA = acceptanceKey(login, runId, "acceptance-subject-a", env);
  const subjectB = acceptanceKey(login, runId, "acceptance-subject-b", env);
  const otherPolicy = acceptanceKey(contact, runId, "acceptance-subject-a", env);
  const otherRun = acceptanceKey(login, `${runId}-isolated`, "acceptance-subject-a", env);
  const deterministic = acceptanceKey(login, runId, "acceptance-subject-a", env);
  for (const key of [subjectA, subjectB, otherPolicy, otherRun]) trackedKeys.add(key);
  check(new Set([subjectA, subjectB, otherPolicy, otherRun]).size === 4, "staging_rate_limit_isolation_key_collision");
  check(subjectA === deterministic, "staging_rate_limit_key_not_deterministic");
  check([subjectA, subjectB, otherPolicy, otherRun].every((key) => key.startsWith(`${EXPECTED_PREFIX}:staging:`)), "staging_rate_limit_prefix_escape");
  check([subjectA, subjectB, otherPolicy, otherRun].every((key) => !key.includes("acceptance-subject") && !key.includes(runId)), "staging_rate_limit_raw_subject_leaked");
  const results = await Promise.all([
    provider.check({ key: subjectB, policy: login }),
    provider.check({ key: otherPolicy, policy: contact }),
    provider.check({ key: otherRun, policy: login })
  ]);
  check(results.every((result) => result.allowed), "staging_rate_limit_isolation_request_failed");
  return { subject: "isolated", policy: "isolated", run: "isolated", deterministicHmac: true, rawSubjectVisible: false, prefixEscape: false };
}

async function verifyFailurePaths(client: Redis, realProvider: RateLimitProvider, env: AcceptanceEnvironment, runId: string, trackedKeys: Set<string>) {
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);
  const login = getRateLimitPolicy("login");
  const observableIdentity = { acceptanceRun: runId, subject: "acceptance-observability-subject" };
  const observableKey = buildRateLimitKey({ policy: login, parts: { ip: "unknown", ...observableIdentity }, env });
  trackedKeys.add(observableKey);
  setRateLimitProviderForTesting(realProvider);
  let allowedObserved = false;
  let deniedObserved = false;
  for (let index = 0; index <= login.limit; index += 1) {
    const result = await enforceRateLimit({ policyId: "login", headers: new Headers(), route: "/api/login", method: "POST", identity: observableIdentity, env });
    if (index === 0) allowedObserved = result.allowed;
    if (index === login.limit) deniedObserved = !result.allowed && result.reason === "limit_exceeded";
  }

  const corruptedToken = `${env.UPSTASH_REDIS_REST_TOKEN.startsWith("x") ? "y" : "x"}${env.UPSTASH_REDIS_REST_TOKEN.slice(1)}`;
  const authProvider = createUpstashRateLimitProvider({ url: env.UPSTASH_REDIS_REST_URL, token: corruptedToken, timeoutMs: 1_000 });
  setRateLimitProviderForTesting(authProvider);
  const authIdentity = { acceptanceRun: runId, subject: "acceptance-auth-subject" };
  trackedKeys.add(buildRateLimitKey({ policy: login, parts: { ip: "unknown", ...authIdentity }, env }));
  const auth = await enforceRateLimit({ policyId: "login", headers: new Headers(), route: "/api/login", method: "POST", identity: authIdentity, env });
  check(!auth.allowed && auth.reason === "provider_auth_failed" && !auth.failOpen, "staging_rate_limit_auth_classification_invalid");
  check(await client.ping() === "PONG", "staging_rate_limit_valid_credential_not_restored");

  const timeoutProvider = createUpstashRateLimitProvider({
    url: "https://offline-timeout-fixture.upstash.io",
    token: "offline-timeout-fixture-token",
    timeoutMs: 1_000,
    client: new HangingEvalClient()
  });
  setRateLimitProviderForTesting(timeoutProvider);
  const timeoutStarted = Date.now();
  const timeout = await enforceRateLimit({ policyId: "login", headers: new Headers(), route: "/api/login", method: "POST", env });
  const timeoutElapsed = Date.now() - timeoutStarted;
  check(!timeout.allowed && timeout.reason === "provider_timeout" && timeoutElapsed >= 900 && timeoutElapsed < 2_000, "staging_rate_limit_timeout_contract_invalid");

  const failOpen = await enforceWithProvider(timeoutProvider, "contact_form", env);
  check(failOpen.allowed && failOpen.failOpen && failOpen.reason === "provider_timeout", "staging_rate_limit_fail_open_contract_invalid");
  const unavailableProvider = createUpstashRateLimitProvider({
    url: "https://offline-unavailable-fixture.upstash.io",
    token: "offline-unavailable-fixture-token",
    timeoutMs: 1_000,
    client: new FailingEvalClient()
  });
  const unavailable = await enforceWithProvider(unavailableProvider, "login", env);
  check(!unavailable.allowed && unavailable.reason === "provider_unavailable", "staging_rate_limit_unavailable_classification_invalid");
  const invalid = await enforceWithProvider(createUnconfiguredRateLimitProvider(), "login", env);
  check(!invalid.allowed && invalid.reason === "configuration_invalid", "staging_rate_limit_configuration_classification_invalid");

  check(allowedObserved && deniedObserved, "staging_rate_limit_observability_decisions_missing");
  const eventTypes = new Set(observability.events.map((event) => event.eventType));
  for (const eventType of [
    securityEventTypes.rateLimitExceeded,
    securityEventTypes.rateLimitProviderAuthFailed,
    securityEventTypes.rateLimitProviderTimeout,
    securityEventTypes.rateLimitProviderUnavailable,
    securityEventTypes.rateLimitConfigurationInvalid,
    securityEventTypes.rateLimitFailOpen
  ]) check(eventTypes.has(eventType), `staging_rate_limit_observability_missing_${eventType.replaceAll(".", "_")}`);
  const serialized = JSON.stringify(observability.events);
  const forbidden = [env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN, corruptedToken, observableKey, runId, ...Object.values(observableIdentity), ...Object.values(authIdentity)];
  check(forbidden.every((value) => !serialized.includes(value)), "staging_rate_limit_observability_secret_leak");
  return {
    allowedDecision: allowedObserved,
    deniedEvent: true,
    authFailure: "provider_auth_failed",
    validCredentialRecheck: "pass",
    timeout: "provider_timeout_controlled_offline",
    timeoutMs: 1_000,
    unavailable: "provider_unavailable_controlled_offline",
    configuration: "configuration_invalid_controlled_offline",
    failClosed: true,
    failOpenByPolicyOnly: true,
    globalFallback: false,
    dryRun: false,
    redaction: "pass",
    quotaAndMalformedResponse: "offline_regression_only"
  };
}

async function enforceWithProvider(provider: RateLimitProvider, policyId: "login" | "contact_form", env: AcceptanceEnvironment) {
  setRateLimitProviderForTesting(provider);
  return enforceRateLimit({ policyId, headers: new Headers(), route: policyId === "login" ? "/api/login" : "/iletisim", method: "POST", env });
}

function acceptanceKey(policy: RateLimitPolicy, runId: string, subject: string, env: AcceptanceEnvironment) {
  return buildRateLimitKey({ policy, parts: { acceptanceNamespace: "staging-acceptance", acceptanceRun: runId, subject }, env });
}

async function cleanupExactKeys(client: Redis, keys: Set<string>) {
  for (const key of keys) await client.del(key);
  let remaining = 0;
  for (const key of keys) remaining += await client.exists(key);
  return remaining;
}

function required(env: Record<string, string | undefined>, key: string): string {
  const value = env[key]?.trim();
  assert.ok(value, `staging_rate_limit_missing_${key.toLowerCase()}`);
  assertions += 1;
  return value;
}

function isPlaceholder(value: string) {
  const normalized = value.trim().toLowerCase();
  return normalized === "<secret>" || normalized === "change-me" || normalized === "placeholder" || normalized.startsWith("your-");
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

function sleep(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

class HangingEvalClient implements UpstashEvalClient {
  async eval() { return new Promise<unknown>(() => undefined); }
}

class FailingEvalClient implements UpstashEvalClient {
  async eval() { throw new TypeError("controlled offline transport failure"); }
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.match(/\b(staging_rate_limit_[a-z0-9_.-]+)\b/i)?.[1] ?? (error instanceof Error ? error.constructor.name : "unknown_error");
}

void main().catch((error) => {
  console.error(`Staging rate-limit acceptance failed: ${safeError(error)}`);
  process.exitCode = 1;
});
