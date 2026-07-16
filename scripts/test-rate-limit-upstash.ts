import assert from "node:assert/strict";
import { getRateLimitConfig } from "../lib/rate-limit/config";
import { buildRateLimitKey } from "../lib/rate-limit/keys";
import { enforceRateLimit } from "../lib/rate-limit/limiter";
import { createMemoryRateLimitProvider } from "../lib/rate-limit/memory-provider";
import { getRateLimitPolicy } from "../lib/rate-limit/policies";
import { createRateLimitProvider, setRateLimitProviderForTesting } from "../lib/rate-limit/provider";
import {
  assertUpstashServerRuntime,
  createUpstashRateLimitProvider,
  type UpstashEvalClient,
  upstashAtomicFixedWindowScriptForTesting,
  UpstashProviderError
} from "../lib/rate-limit/upstash-provider";
import { MemoryObservabilityProvider } from "../lib/observability/providers";
import { setObservabilityProviderForTesting } from "../lib/observability/reporter";
import { securityEventTypes } from "../lib/observability/events";

const fixtureUrl = "https://offline-rate-limit-fixture.upstash.io";
const fixtureToken = "offline-fixture-token-not-a-real-secret";
let assertions = 0;

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  const previous = { ...process.env };
  try {
    verifyConfig();
    verifyKeyIsolation();
    await verifyFixedWindowAndAtomicity();
    await verifyFailures();
    await verifyLimiterSemantics();
    await verifyProviderSelection();
    verifyServerOnlyGuard();
    console.log(`Offline Upstash rate-limit tests passed (${assertions} checks).`);
  } finally {
    setRateLimitProviderForTesting(null);
    setObservabilityProviderForTesting(null);
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
}

function verifyConfig() {
  const valid = upstashEnv();
  const config = getRateLimitConfig(valid);
  check(config.effectiveProvider === "upstash" && config.configured && config.distributed, "Valid Upstash config must select distributed provider.");
  check(config.providerTimeoutMs === 250, "Provider timeout must parse.");
  check(config.distributedAcceptancePassed === false, "Offline config must not imply remote acceptance.");
  check(getRateLimitConfig({ ...valid, UPSTASH_REDIS_REST_URL: "" }).issues.includes("upstash_url_missing"), "Missing URL must fail.");
  check(getRateLimitConfig({ ...valid, UPSTASH_REDIS_REST_TOKEN: "" }).issues.includes("upstash_token_missing"), "Missing token must fail.");
  check(getRateLimitConfig({ ...valid, UPSTASH_REDIS_REST_URL: "http://offline-rate-limit-fixture.upstash.io" }).issues.includes("upstash_url_https_required"), "HTTP URL must fail.");
  check(getRateLimitConfig({ ...valid, UPSTASH_REDIS_REST_URL: "https://user:pass@offline-rate-limit-fixture.upstash.io" }).issues.includes("upstash_url_credentials_rejected"), "Embedded URL credentials must fail.");
  check(getRateLimitConfig({ ...valid, UPSTASH_REDIS_REST_URL: "https://example.test" }).issues.includes("upstash_url_host_rejected"), "Non-Upstash host must fail.");
  check(getRateLimitConfig({ ...valid, UPSTASH_REDIS_REST_URL: `${fixtureUrl}/path` }).issues.includes("upstash_url_path_rejected"), "URL path must fail.");
  check(getRateLimitConfig({ ...valid, RATE_LIMIT_PROVIDER_TIMEOUT_MS: "0" }).issues.includes("rate_limit_provider_timeout_invalid"), "Invalid timeout must fail.");
  check(getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "memory" }).effectiveProvider === "unconfigured", "Production memory must fail closed.");
  check(getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "noop" }).effectiveProvider === "unconfigured", "Production noop must fail closed.");
  check(getRateLimitConfig({ APP_ENV: "production", NODE_ENV: "production", RATE_LIMIT_PROVIDER: "unconfigured" }).effectiveProvider === "unconfigured", "Explicit unconfigured provider must remain unconfigured.");
}

function verifyKeyIsolation() {
  const policy = getRateLimitPolicy("login");
  const firstEnv = { ...upstashEnv(), RATE_LIMIT_PREFIX: "office-a", RATE_LIMIT_HASH_SECRET: "hash-secret-a" };
  const secondEnv = { ...firstEnv, RATE_LIMIT_PREFIX: "office-b" };
  const thirdEnv = { ...firstEnv, RATE_LIMIT_HASH_SECRET: "hash-secret-b" };
  const rawIdentifier = "person@example.test";
  const first = buildRateLimitKey({ policy, parts: { ip: "203.0.113.9", login: rawIdentifier }, env: firstEnv });
  const second = buildRateLimitKey({ policy, parts: { ip: "203.0.113.9", login: rawIdentifier }, env: secondEnv });
  const third = buildRateLimitKey({ policy, parts: { ip: "203.0.113.9", login: rawIdentifier }, env: thirdEnv });
  const otherPolicy = buildRateLimitKey({ policy: getRateLimitPolicy("contact_form"), parts: { ip: "203.0.113.9", login: rawIdentifier }, env: firstEnv });
  check(first !== second, "Different prefixes must isolate keys.");
  check(first !== third, "Different HMAC secrets must isolate keys.");
  check(first !== otherPolicy, "Different policies must isolate keys.");
  check(!first.includes(rawIdentifier) && !first.includes("203.0.113.9"), "Raw identifier and IP must not appear in Redis key.");
  check(first.length <= 180, "Redis key length must be bounded.");
}

async function verifyFixedWindowAndAtomicity() {
  let now = Date.parse("2026-07-16T12:00:00Z");
  const client = new FakeUpstashClient(() => now);
  const provider = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client, now: () => now });
  const policy = { ...getRateLimitPolicy("login"), limit: 3, windowSeconds: 10 };

  const first = await provider.check({ key: "fixture:staging:login:hash-a", policy, now: new Date(now) });
  const second = await provider.check({ key: "fixture:staging:login:hash-a", policy, now: new Date(now) });
  const third = await provider.check({ key: "fixture:staging:login:hash-a", policy, now: new Date(now) });
  const fourth = await provider.check({ key: "fixture:staging:login:hash-a", policy, now: new Date(now) });
  check(first.allowed && first.remaining === 2, "First request must be allowed.");
  check(second.allowed && second.remaining === 1, "Remaining must decrement.");
  check(third.allowed && third.remaining === 0, "Last request at limit must be allowed.");
  check(!fourth.allowed && fourth.reason === "limit_exceeded", "Request over limit must be denied.");
  check(fourth.retryAfterSeconds > 0 && fourth.retryAfterSeconds <= 10, "Retry-after must match active window.");
  check(client.calls.every((call) => call.script.includes("INCR") && call.script.includes("EXPIRE") && call.script.includes("TTL")), "Adapter must execute atomic increment and TTL script.");
  check(client.calls.length === 4, "Each check must use one atomic provider round-trip.");
  check(client.permanentKeyCount() === 0, "No TTL-less key may remain.");

  const other = await provider.check({ key: "fixture:staging:login:hash-b", policy, now: new Date(now) });
  check(other.allowed && other.remaining === 2, "Different identifiers must remain isolated.");
  now += 11_000;
  const reset = await provider.check({ key: "fixture:staging:login:hash-a", policy, now: new Date(now) });
  check(reset.allowed && reset.remaining === 2, "Expired window must reset.");

  const concurrencyClient = new FakeUpstashClient(() => now);
  const concurrencyProvider = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: concurrencyClient, now: () => now });
  const concurrent = await Promise.all(Array.from({ length: 20 }, () => concurrencyProvider.check({ key: "fixture:staging:login:parallel", policy, now: new Date(now) })));
  check(concurrent.filter((result) => result.allowed).length === policy.limit, "Parallel requests must not exceed policy limit.");
  check(concurrencyClient.permanentKeyCount() === 0, "Concurrent counter must retain TTL.");
  check(upstashAtomicFixedWindowScriptForTesting.includes("return { count, ttl }"), "Atomic script must return count and TTL together.");
}

async function verifyFailures() {
  const policy = getRateLimitPolicy("login");
  const input = { key: "fixture:staging:login:failure", policy };
  const timeout = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 100, client: new HangingClient() });
  check((await timeout.check(input)).reason === "provider_timeout", "Timeout must be distinct.");
  const network = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new FailingClient(new TypeError("offline network failure")) });
  check((await network.check(input)).reason === "provider_unavailable", "Network failure must be distinct.");
  const unauthorized = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new FailingClient(new UpstashProviderError("provider_auth_failed", 401)) });
  check((await unauthorized.check(input)).reason === "provider_auth_failed", "401 must map to auth failure.");
  const readonly = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new FailingClient(new UpstashProviderError("provider_auth_failed", 403)) });
  check((await readonly.check(input)).reason === "provider_auth_failed", "Write-denied token must fail safely.");
  const quota = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new FailingClient(new UpstashProviderError("provider_rate_limited", 429)) });
  check((await quota.check(input)).reason === "provider_rate_limited", "Provider quota failure must remain distinct from route limit.");
  const command = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new FailingClient(new Error("offline command error")) });
  check((await command.check(input)).reason === "provider_command_error", "Command error must remain distinct.");
  const malformed = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new StaticClient(["bad", -1]) });
  check((await malformed.check(input)).reason === "provider_response_invalid", "Malformed response must fail safely.");
  const invalidKey = await createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client: new StaticClient([1, 10]) }).check({ ...input, key: "../raw identifier" });
  check(invalidKey.reason === "configuration_invalid", "Unsafe key must fail before provider command.");
  const serialized = JSON.stringify([await timeout.check(input), await unauthorized.check(input), await malformed.check(input)]);
  check(!serialized.includes(fixtureToken) && !serialized.includes(fixtureUrl), "Provider results must not expose URL or token.");
}

async function verifyLimiterSemantics() {
  const now = Date.parse("2026-07-16T13:00:00Z");
  const client = new FakeUpstashClient(() => now);
  const provider = createUpstashRateLimitProvider({ url: fixtureUrl, token: fixtureToken, timeoutMs: 250, client, now: () => now });
  setRateLimitProviderForTesting(provider);
  Object.assign(process.env, upstashEnv(), { RATE_LIMIT_DRY_RUN: "true" });
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);
  for (let index = 0; index < 5; index += 1) {
    await enforceRateLimit({ policyId: "contact_form", headers: new Headers(), route: "/iletisim", method: "POST", identity: { email: "person@example.test" } });
  }
  const dryRun = await enforceRateLimit({ policyId: "contact_form", headers: new Headers(), route: "/iletisim", method: "POST", identity: { email: "person@example.test" } });
  check(dryRun.allowed && dryRun.dryRun && dryRun.reason === "dry_run_exceeded", "Upstash denial must preserve existing dry-run semantics.");
  check(observability.events.some((event) => event.eventType === securityEventTypes.rateLimitDryRunExceeded), "Dry-run denial must emit existing event.");
  const eventText = JSON.stringify(observability.events);
  check(!eventText.includes("person@example.test") && !eventText.includes(fixtureToken) && !eventText.includes(fixtureUrl), "Observability must not expose identity or provider credentials.");

  setRateLimitProviderForTesting(new FailingProvider("provider_timeout"));
  Object.assign(process.env, { RATE_LIMIT_DRY_RUN: "false" });
  const failClosed = await enforceRateLimit({ policyId: "login", headers: new Headers(), route: "/api/login", method: "POST" });
  const failOpen = await enforceRateLimit({ policyId: "contact_form", headers: new Headers(), route: "/iletisim", method: "POST" });
  check(!failClosed.allowed && !failClosed.failOpen, "Sensitive policy must fail closed on Upstash outage.");
  check(failOpen.allowed && failOpen.failOpen, "Existing public-form fail-open-with-event policy must remain unchanged.");
  check(observability.events.some((event) => event.eventType === securityEventTypes.rateLimitProviderTimeout), "Timeout must emit distinct observability event.");
}

async function verifyProviderSelection() {
  const memory = createRateLimitProvider({ ...upstashEnv(), APP_ENV: "local", NODE_ENV: "development", RATE_LIMIT_PROVIDER: "memory" });
  check(memory.name === "memory", "Upstash env values must not activate provider while memory is selected.");
  const upstash = createRateLimitProvider(upstashEnv());
  check(upstash.name === "upstash" && upstash.distributed, "Valid config must create Upstash provider without remote call.");
  const missing = createRateLimitProvider({ ...upstashEnv(), UPSTASH_REDIS_REST_TOKEN: "" });
  check(missing.name === "unconfigured", "Missing token must not fall back to memory or noop.");
  const memoryProvider = createMemoryRateLimitProvider();
  const policy = { ...getRateLimitPolicy("login"), limit: 1 };
  check((await memoryProvider.check({ key: "memory-regression", policy })).allowed, "Memory provider first request must remain allowed.");
  check(!(await memoryProvider.check({ key: "memory-regression", policy })).allowed, "Memory provider limit semantics must remain unchanged.");
}

function verifyServerOnlyGuard() {
  assert.throws(() => assertUpstashServerRuntime({}), /configuration_invalid/);
  assertions += 1;
  assert.doesNotThrow(() => assertUpstashServerRuntime(undefined));
  assertions += 1;
}

function upstashEnv() {
  return {
    APP_ENV: "staging",
    NODE_ENV: "production",
    RATE_LIMIT_PROVIDER: "upstash",
    RATE_LIMIT_PREFIX: "offline-fixture",
    RATE_LIMIT_HASH_SECRET: "offline-hmac-secret",
    RATE_LIMIT_TRUST_PROXY: "true",
    RATE_LIMIT_DRY_RUN: "false",
    RATE_LIMIT_PROVIDER_TIMEOUT_MS: "250",
    RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED: "false",
    UPSTASH_REDIS_REST_URL: fixtureUrl,
    UPSTASH_REDIS_REST_TOKEN: fixtureToken
  } satisfies Record<string, string>;
}

class FakeUpstashClient implements UpstashEvalClient {
  readonly calls: Array<{ script: string; key: string; args: readonly unknown[] }> = [];
  private readonly buckets = new Map<string, { count: number; expiresAt: number }>();

  constructor(private readonly now: () => number) {}

  async eval(script: string, keys: string[], args: readonly unknown[]) {
    const key = keys[0] ?? "";
    const windowSeconds = Number(args[0]);
    this.calls.push({ script, key, args });
    const current = this.now();
    const existing = this.buckets.get(key);
    if (existing && existing.expiresAt <= current) this.buckets.delete(key);
    const bucket = this.buckets.get(key) ?? { count: 0, expiresAt: current + windowSeconds * 1_000 };
    bucket.count += 1;
    this.buckets.set(key, bucket);
    return [bucket.count, Math.max(1, Math.ceil((bucket.expiresAt - current) / 1_000))];
  }

  permanentKeyCount() {
    return Array.from(this.buckets.values()).filter((bucket) => !Number.isFinite(bucket.expiresAt)).length;
  }
}

class StaticClient implements UpstashEvalClient {
  constructor(private readonly response: unknown) {}
  async eval() { return this.response; }
}

class FailingClient implements UpstashEvalClient {
  constructor(private readonly error: Error) {}
  async eval() { throw this.error; }
}

class HangingClient implements UpstashEvalClient {
  async eval() { return new Promise<unknown>(() => undefined); }
}

class FailingProvider {
  readonly name = "upstash" as const;
  readonly distributed = true;
  constructor(private readonly reason: "provider_timeout") {}
  async check(input: Parameters<ReturnType<typeof createUpstashRateLimitProvider>["check"]>[0]) {
    const now = input.now ?? new Date();
    return {
      allowed: false,
      limit: input.policy.limit,
      remaining: 0,
      resetAt: new Date(now.getTime() + input.policy.windowSeconds * 1_000),
      retryAfterSeconds: input.policy.windowSeconds,
      policyId: input.policy.id,
      provider: this.name,
      reason: this.reason,
      providerAvailable: false
    };
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Offline Upstash rate-limit tests failed.");
  process.exitCode = 1;
});
