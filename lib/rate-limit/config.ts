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
  hashSecretConfigured: boolean;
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
  const issues: string[] = [];
  let effectiveProvider: RateLimitProviderName = "unconfigured";
  let configured = false;
  let distributed = false;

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
  } else {
    effectiveProvider = "unconfigured";
    distributed = true;
    issues.push("distributed_provider_contract_pending");
  }

  if (productionLike && !hashSecretConfigured) issues.push("rate_limit_hash_secret_missing");
  if (productionLike && dryRun) issues.push("rate_limit_dry_run_enabled");
  if (productionLike && !trustProxy) issues.push("trusted_proxy_contract_missing");
  if (productionLike && !distributed) issues.push("distributed_provider_missing");

  return {
    runtime,
    requestedProvider,
    effectiveProvider,
    configured,
    distributed,
    dryRun,
    trustProxy,
    prefix: safePrefix(env.RATE_LIMIT_PREFIX),
    hashSecretConfigured,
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
