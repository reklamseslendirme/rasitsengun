import { Redis } from "@upstash/redis";
import type { RateLimitCheckInput, RateLimitProvider, RateLimitResult } from "@/lib/rate-limit/types";

const atomicFixedWindowScript = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("TTL", KEYS[1])
if ttl < 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

export type UpstashEvalClient = {
  eval(script: string, keys: string[], args: readonly unknown[]): Promise<unknown>;
};

type UpstashProviderOptions = {
  url: string;
  token: string;
  timeoutMs: number;
  client?: UpstashEvalClient;
  now?: () => number;
};

type ProviderFailureReason = Extract<
  RateLimitResult["reason"],
  "provider_unavailable" | "provider_timeout" | "provider_auth_failed" | "provider_rate_limited" | "provider_response_invalid" | "provider_command_error" | "configuration_invalid"
>;

export class UpstashProviderError extends Error {
  constructor(public readonly reason: ProviderFailureReason, public readonly status?: number) {
    super(reason);
    this.name = "UpstashProviderError";
  }
}

export function createUpstashRateLimitProvider(options: UpstashProviderOptions): RateLimitProvider {
  assertServerRuntime();
  assertOptions(options);
  const now = options.now ?? (() => Date.now());
  const client = options.client ?? new Redis({
    url: options.url,
    token: options.token,
    retry: { retries: 0 },
    signal: () => AbortSignal.timeout(options.timeoutMs),
    enableTelemetry: false,
    latencyLogging: false
  });

  return {
    name: "upstash",
    distributed: true,
    async check(input) {
      const current = input.now?.getTime() ?? now();
      try {
        validateInput(input);
        const response = await withTimeout(
          client.eval(atomicFixedWindowScript, [input.key], [input.policy.windowSeconds]),
          options.timeoutMs
        );
        const [count, ttl] = parseCounterResponse(response, input.policy.windowSeconds);
        const allowed = count <= input.policy.limit;
        const resetAt = current + ttl * 1_000;
        return {
          allowed,
          limit: input.policy.limit,
          remaining: Math.max(input.policy.limit - count, 0),
          resetAt: new Date(resetAt),
          retryAfterSeconds: Math.max(1, ttl),
          policyId: input.policy.id,
          provider: "upstash",
          reason: allowed ? "ok" : "limit_exceeded",
          providerAvailable: true
        };
      } catch (error) {
        return unavailable(input, current, classifyFailure(error));
      }
    }
  };
}

export function assertUpstashServerRuntime(runtimeWindow: unknown = typeof window === "undefined" ? undefined : window) {
  if (runtimeWindow !== undefined) throw new UpstashProviderError("configuration_invalid");
}

function assertServerRuntime() {
  assertUpstashServerRuntime();
}

function assertOptions(options: UpstashProviderOptions) {
  if (!options.url || !options.token || !Number.isInteger(options.timeoutMs) || options.timeoutMs < 100 || options.timeoutMs > 10_000) {
    throw new UpstashProviderError("configuration_invalid");
  }
}

function validateInput(input: RateLimitCheckInput) {
  if (!/^[a-z0-9:_-]{1,180}$/i.test(input.key)) throw new UpstashProviderError("configuration_invalid");
  if (!Number.isInteger(input.policy.limit) || input.policy.limit < 1 || input.policy.limit > 1_000_000) throw new UpstashProviderError("configuration_invalid");
  if (!Number.isInteger(input.policy.windowSeconds) || input.policy.windowSeconds < 1 || input.policy.windowSeconds > 86_400) throw new UpstashProviderError("configuration_invalid");
}

function parseCounterResponse(value: unknown, windowSeconds: number): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) throw new UpstashProviderError("provider_response_invalid");
  const count = Number(value[0]);
  const ttl = Number(value[1]);
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(ttl) || ttl < 1 || ttl > windowSeconds) {
    throw new UpstashProviderError("provider_response_invalid");
  }
  return [count, ttl];
}

function unavailable(input: RateLimitCheckInput, current: number, reason: ProviderFailureReason): RateLimitResult {
  return {
    allowed: false,
    limit: input.policy.limit,
    remaining: 0,
    resetAt: new Date(current + input.policy.windowSeconds * 1_000),
    retryAfterSeconds: input.policy.windowSeconds,
    policyId: input.policy.id,
    provider: "upstash",
    reason,
    providerAvailable: false
  };
}

function classifyFailure(error: unknown): ProviderFailureReason {
  if (error instanceof UpstashProviderError) return error.reason;
  if (typeof error === "object" && error && "status" in error) {
    const status = Number(error.status);
    if (status === 401 || status === 403) return "provider_auth_failed";
    if (status === 429) return "provider_rate_limited";
  }
  if (error instanceof DOMException && error.name === "TimeoutError") return "provider_timeout";
  if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) return "provider_timeout";
  if (error instanceof Error && /unauthorized|forbidden|authentication/i.test(error.message)) return "provider_auth_failed";
  if (error instanceof Error && /too many requests|rate.?limit|\b429\b/i.test(error.message)) return "provider_rate_limited";
  if (error instanceof TypeError) return "provider_unavailable";
  return "provider_command_error";
}

function withTimeout<T>(operation: Promise<T>, timeoutMs: number) {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new UpstashProviderError("provider_timeout")), timeoutMs);
    operation.then(
      (value) => { clearTimeout(timeout); resolve(value); },
      (error) => { clearTimeout(timeout); reject(error); }
    );
  });
}

export const upstashAtomicFixedWindowScriptForTesting = atomicFixedWindowScript;
