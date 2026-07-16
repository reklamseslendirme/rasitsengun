import { classifyRuntimeEnvironment, normalize, truthy, type AppRuntimeEnvironment } from "@/lib/config/runtime-environment";
import type { RateLimitProviderName } from "@/lib/rate-limit/types";

export type RateLimitConfig = {
  runtime: AppRuntimeEnvironment;
  requestedProvider: string;
  effectiveProvider: RateLimitProviderName;
  configured: boolean;
  distributed: boolean;
  dryRun: boolean;
  trustProxy: boolean;
  prefix: string;
  providerTimeoutMs: number;
  upstashUrl?: string;
  upstashToken?: string;
  hashSecretConfigured: boolean;
  distributedAcceptancePassed: boolean;
  productionReady: boolean;
  issues: string[];
};

const weakSecrets = new Set(["", "change-me", "dev-secret", "local-rate-limit-development-secret"]);

export function getRateLimitConfig(env: Record<string, string | undefined> = process.env): RateLimitConfig {
  const runtime = classifyRuntimeEnvironment(env);
  const requestedProvider = normalize(env.RATE_LIMIT_PROVIDER) || "memory";
  const productionLike = runtime === "production" || runtime === "staging";
  const dryRun = truthy(env.RATE_LIMIT_DRY_RUN);
  const trustProxy = truthy(env.RATE_LIMIT_TRUST_PROXY);
  const hashSecret = env.RATE_LIMIT_HASH_SECRET?.trim() ?? "";
  const hashSecretConfigured = !weakSecrets.has(hashSecret);
  const providerTimeoutMs = timeoutMs(env.RATE_LIMIT_PROVIDER_TIMEOUT_MS);
  const distributedAcceptancePassed = truthy(env.RATE_LIMIT_DISTRIBUTED_ACCEPTANCE_PASSED);
  const issues: string[] = [];
  let effectiveProvider: RateLimitProviderName = "unconfigured";
  let configured = false;
  let distributed = false;
  let upstashUrl: string | undefined;
  let upstashToken: string | undefined;

  if (requestedProvider === "memory") {
    effectiveProvider = productionLike ? "unconfigured" : "memory";
    configured = !productionLike;
    if (productionLike) issues.push("memory_provider_not_allowed");
  } else if (requestedProvider === "noop") {
    effectiveProvider = productionLike ? "unconfigured" : "noop";
    configured = !productionLike;
    if (productionLike) issues.push("noop_provider_not_allowed");
  } else if (requestedProvider === "unconfigured") {
    effectiveProvider = "unconfigured";
    issues.push("rate_limit_provider_unconfigured");
  } else if (requestedProvider === "upstash") {
    distributed = true;
    const url = validateUpstashUrl(env.UPSTASH_REDIS_REST_URL);
    const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (!url.ok) issues.push(url.issue);
    if (!token) issues.push("upstash_token_missing");
    if (url.ok && token) {
      effectiveProvider = "upstash";
      configured = true;
      upstashUrl = url.value;
      upstashToken = token;
    }
  } else {
    effectiveProvider = "unconfigured";
    issues.push("unsupported_rate_limit_provider");
  }

  if (productionLike && !hashSecretConfigured) issues.push("rate_limit_hash_secret_missing");
  if (productionLike && dryRun) issues.push("rate_limit_dry_run_enabled");
  if (productionLike && !trustProxy) issues.push("trusted_proxy_contract_missing");
  if (productionLike && !distributed) issues.push("distributed_provider_missing");
  if (env.RATE_LIMIT_PROVIDER_TIMEOUT_MS?.trim() && providerTimeoutMs === null) issues.push("rate_limit_provider_timeout_invalid");

  const effectiveTimeoutMs = providerTimeoutMs ?? 1_000;

  return {
    runtime,
    requestedProvider,
    effectiveProvider,
    configured,
    distributed,
    dryRun,
    trustProxy,
    prefix: safePrefix(env.RATE_LIMIT_PREFIX),
    providerTimeoutMs: effectiveTimeoutMs,
    upstashUrl,
    upstashToken,
    hashSecretConfigured,
    distributedAcceptancePassed,
    productionReady: productionLike ? issues.length === 0 && configured && distributed : configured,
    issues
  };
}

export function rateLimitHashSecret(env: Record<string, string | undefined> = process.env) {
  return env.RATE_LIMIT_HASH_SECRET?.trim() || "local-rate-limit-development-secret";
}

function safePrefix(value: string | undefined) {
  const clean = (value ?? "rasitsengun").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return clean.slice(0, 40) || "rasitsengun";
}

function validateUpstashUrl(value: string | undefined): { ok: true; value: string } | { ok: false; issue: string } {
  const clean = value?.trim();
  if (!clean) return { ok: false, issue: "upstash_url_missing" };
  try {
    const url = new URL(clean);
    if (url.protocol !== "https:") return { ok: false, issue: "upstash_url_https_required" };
    if (url.username || url.password || url.search || url.hash) return { ok: false, issue: "upstash_url_credentials_rejected" };
    if (url.port && url.port !== "443") return { ok: false, issue: "upstash_url_port_rejected" };
    if (url.pathname !== "/") return { ok: false, issue: "upstash_url_path_rejected" };
    if (!url.hostname.toLowerCase().endsWith(".upstash.io")) return { ok: false, issue: "upstash_url_host_rejected" };
    return { ok: true, value: url.origin };
  } catch {
    return { ok: false, issue: "upstash_url_invalid" };
  }
}

function timeoutMs(value: string | undefined) {
  if (!value?.trim()) return 1_000;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 100 && parsed <= 10_000 ? parsed : null;
}
