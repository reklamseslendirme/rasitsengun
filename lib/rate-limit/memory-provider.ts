import type { RateLimitCheckInput, RateLimitProvider } from "@/lib/rate-limit/types";

type Bucket = {
  count: number;
  resetAt: number;
};

export function createMemoryRateLimitProvider(now: () => number = () => Date.now()): RateLimitProvider {
  const buckets = new Map<string, Bucket>();

  return {
    name: "memory",
    distributed: false,
    async check(input: RateLimitCheckInput) {
      const current = input.now?.getTime() ?? now();
      cleanupExpired(buckets, current);
      const bucket = buckets.get(input.key);
      const resetAt = bucket?.resetAt ?? current + input.policy.windowSeconds * 1000;

      if (!bucket || bucket.resetAt <= current) {
        buckets.set(input.key, { count: 1, resetAt });
        return result(input, true, input.policy.limit - 1, resetAt, "ok");
      }

      if (bucket.count >= input.policy.limit) {
        return result(input, false, 0, bucket.resetAt, "limit_exceeded");
      }

      bucket.count += 1;
      return result(input, true, Math.max(input.policy.limit - bucket.count, 0), bucket.resetAt, "ok");
    },
    resetForTesting() {
      buckets.clear();
    }
  };
}

function cleanupExpired(buckets: Map<string, Bucket>, now: number) {
  if (buckets.size < 1000) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function result(
  input: RateLimitCheckInput,
  allowed: boolean,
  remaining: number,
  resetAtMs: number,
  reason: "ok" | "limit_exceeded"
) {
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - (input.now?.getTime() ?? Date.now())) / 1000));
  return {
    allowed,
    limit: input.policy.limit,
    remaining,
    resetAt: new Date(resetAtMs),
    retryAfterSeconds,
    policyId: input.policy.id,
    provider: "memory" as const,
    reason,
    providerAvailable: true
  };
}
