import { getRateLimitConfig } from "@/lib/rate-limit/config";
import { createMemoryRateLimitProvider } from "@/lib/rate-limit/memory-provider";
import { createNoopRateLimitProvider, createUnconfiguredRateLimitProvider } from "@/lib/rate-limit/unconfigured-provider";
import { createUpstashRateLimitProvider } from "@/lib/rate-limit/upstash-provider";
import type { RateLimitProvider } from "@/lib/rate-limit/types";

let provider: RateLimitProvider | null = null;

export function createRateLimitProvider(env: Record<string, string | undefined> = process.env): RateLimitProvider {
  const config = getRateLimitConfig(env);
  if (config.effectiveProvider === "memory") return createMemoryRateLimitProvider();
  if (config.effectiveProvider === "upstash" && config.upstashUrl && config.upstashToken) {
    return createUpstashRateLimitProvider({
      url: config.upstashUrl,
      token: config.upstashToken,
      timeoutMs: config.providerTimeoutMs
    });
  }
  if (config.effectiveProvider === "noop") return createNoopRateLimitProvider();
  return createUnconfiguredRateLimitProvider();
}

export function getRateLimitProvider() {
  provider ??= createRateLimitProvider();
  return provider;
}

export function setRateLimitProviderForTesting(nextProvider: RateLimitProvider | null) {
  provider = nextProvider;
}

export function rateLimitStatus(env: Record<string, string | undefined> = process.env) {
  const config = getRateLimitConfig(env);
  return {
    requestedProvider: config.requestedProvider,
    effectiveProvider: config.effectiveProvider,
    configured: config.configured,
    distributed: config.distributed,
    dryRun: config.dryRun,
    trustProxy: config.trustProxy,
    hashSecretConfigured: config.hashSecretConfigured,
    providerTimeoutMs: config.providerTimeoutMs,
    distributedAcceptancePassed: config.distributedAcceptancePassed,
    productionReady: config.productionReady,
    issues: config.issues
  };
}
