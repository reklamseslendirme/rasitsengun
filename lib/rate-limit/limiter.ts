import { headers as nextHeaders } from "next/headers";
import { getClientIp, type HeaderReader } from "@/lib/rate-limit/client-ip";
import { getRateLimitConfig } from "@/lib/rate-limit/config";
import { buildRateLimitKey, hashIdentity, normalizeIdentity, type RateLimitKeyPart } from "@/lib/rate-limit/keys";
import { getRateLimitPolicy } from "@/lib/rate-limit/policies";
import { getRateLimitProvider } from "@/lib/rate-limit/provider";
import type { RateLimitDecision, RateLimitPolicyId } from "@/lib/rate-limit/types";
import { securityEventTypes } from "@/lib/observability/events";
import { captureEvent } from "@/lib/observability/reporter";

export type EnforceRateLimitInput = {
  policyId: RateLimitPolicyId;
  headers?: HeaderReader;
  route?: string;
  method?: string;
  actorId?: RateLimitKeyPart;
  actorRole?: string;
  identity?: Record<string, RateLimitKeyPart>;
  env?: Record<string, string | undefined>;
};

export async function enforceRateLimit(input: EnforceRateLimitInput): Promise<RateLimitDecision> {
  const env = input.env ?? process.env;
  const policy = getRateLimitPolicy(input.policyId);
  const headerStore = input.headers ?? await nextHeaders();
  const clientIp = getClientIp(headerStore, env);
  const config = getRateLimitConfig(env);
  const key = buildRateLimitKey({
    policy,
    parts: {
      ip: clientIp.ip,
      actor: input.actorId ? hashIdentity(input.actorId, env) : null,
      role: input.actorRole ?? null,
      ...(input.identity ?? {})
    },
    env
  });
  const provider = getRateLimitProvider();
  const providerResult = await provider.check({ key, policy });
  let allowed = providerResult.allowed;
  let reason = providerResult.reason;
  let failOpen = false;
  let dryRun = false;

  if (!clientIp.valid) {
    await captureRateLimitEvent(securityEventTypes.rateLimitInvalidClientIp, input, providerResult, {
      clientIpSource: clientIp.source,
      clientIpReason: clientIp.reason
    });
  }

  if (!providerResult.providerAvailable) {
    await captureRateLimitEvent(securityEventTypes.rateLimitProviderUnavailable, input, providerResult, {
      failMode: policy.failMode
    });
    if (policy.failMode === "fail_open_with_event") {
      allowed = true;
      failOpen = true;
      await captureRateLimitEvent(securityEventTypes.rateLimitFailOpen, input, providerResult, {
        failMode: policy.failMode
      });
    }
  }

  if (!allowed && config.dryRun && policy.dryRunAllowed) {
    allowed = true;
    dryRun = true;
    reason = "dry_run_exceeded";
    await captureRateLimitEvent(securityEventTypes.rateLimitDryRunExceeded, input, providerResult, {
      failMode: policy.failMode
    });
  } else if (!allowed && providerResult.reason === "limit_exceeded") {
    await captureRateLimitEvent(securityEventTypes.rateLimitExceeded, input, providerResult);
  }

  return {
    ...providerResult,
    allowed,
    reason,
    headers: rateLimitHeaders(providerResult),
    dryRun,
    failOpen,
    clientIpSource: clientIp.source
  };
}

export async function rateLimitIdentityFromForm(input: Record<string, RateLimitKeyPart>) {
  const entries = Object.entries(input).map(([key, value]) => [key, normalizeIdentity(value)] as const);
  return Object.fromEntries(entries);
}

function rateLimitHeaders(result: Pick<RateLimitDecision, "limit" | "remaining" | "resetAt" | "retryAfterSeconds">) {
  return {
    "Retry-After": String(result.retryAfterSeconds),
    "RateLimit-Limit": String(result.limit),
    "RateLimit-Remaining": String(Math.max(result.remaining, 0)),
    "RateLimit-Reset": String(Math.ceil(result.resetAt.getTime() / 1000))
  };
}

async function captureRateLimitEvent(
  eventType: string,
  input: EnforceRateLimitInput,
  result: Pick<RateLimitDecision, "policyId" | "provider" | "retryAfterSeconds" | "reason" | "providerAvailable">,
  metadata?: Record<string, unknown>
) {
  await captureEvent({
    eventType,
    category: "security",
    severity: eventType === securityEventTypes.rateLimitProviderUnavailable ? "error" : getRateLimitPolicy(input.policyId).severity,
    route: input.route,
    method: input.method,
    statusCode: result.reason === "limit_exceeded" ? 429 : undefined,
    actorRole: input.actorRole,
    operation: input.policyId,
    outcome: result.reason === "provider_unavailable" ? "failure" : "rejected",
    provider: result.provider,
    errorCode: result.reason,
    metadata: {
      policyId: result.policyId,
      provider: result.provider,
      providerAvailable: result.providerAvailable,
      retryAfterSeconds: result.retryAfterSeconds,
      ...metadata
    }
  });
}
