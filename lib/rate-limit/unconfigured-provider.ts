import type { RateLimitCheckInput, RateLimitProvider } from "@/lib/rate-limit/types";

export function createUnconfiguredRateLimitProvider(): RateLimitProvider {
  return {
    name: "unconfigured",
    distributed: false,
    async check(input: RateLimitCheckInput) {
      return unavailable(input, "unconfigured");
    }
  };
}

export function createNoopRateLimitProvider(): RateLimitProvider {
  return {
    name: "noop",
    distributed: false,
    async check(input: RateLimitCheckInput) {
      const now = input.now ?? new Date();
      return {
        allowed: true,
        limit: input.policy.limit,
        remaining: input.policy.limit,
        resetAt: new Date(now.getTime() + input.policy.windowSeconds * 1000),
        retryAfterSeconds: input.policy.windowSeconds,
        policyId: input.policy.id,
        provider: "noop",
        reason: "ok",
        providerAvailable: true
      };
    }
  };
}

function unavailable(input: RateLimitCheckInput, provider: "unconfigured") {
  const now = input.now ?? new Date();
  return {
    allowed: false,
    limit: input.policy.limit,
    remaining: 0,
    resetAt: new Date(now.getTime() + input.policy.windowSeconds * 1000),
    retryAfterSeconds: input.policy.windowSeconds,
    policyId: input.policy.id,
    provider,
    reason: "configuration_invalid" as const,
    providerAvailable: false
  };
}
