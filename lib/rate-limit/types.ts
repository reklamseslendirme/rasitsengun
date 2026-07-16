import type { ObservabilitySeverity } from "@/lib/observability/types";

export type RateLimitProviderName = "memory" | "upstash" | "noop" | "unconfigured";
export type RateLimitFailMode = "fail_closed" | "fail_open_with_event" | "dry_run";
export type RateLimitScope = "pre_auth" | "public_form" | "authenticated" | "admin" | "system";

export type RateLimitPolicyId =
  | "login"
  | "contact_form"
  | "appointment"
  | "lead"
  | "document_upload"
  | "ai_assistant"
  | "document_download_denied"
  | "lead_export"
  | "mail_test";

export type RateLimitPolicy = {
  id: RateLimitPolicyId;
  limit: number;
  windowSeconds: number;
  scope: RateLimitScope;
  failMode: RateLimitFailMode;
  severity: ObservabilitySeverity;
  dryRunAllowed: boolean;
  keyStrategy: string;
  description: string;
};

export type RateLimitCheckInput = {
  key: string;
  policy: RateLimitPolicy;
  now?: Date;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
  retryAfterSeconds: number;
  policyId: RateLimitPolicyId;
  provider: RateLimitProviderName;
  reason:
    | "ok"
    | "limit_exceeded"
    | "provider_unavailable"
    | "provider_timeout"
    | "provider_auth_failed"
    | "provider_rate_limited"
    | "provider_response_invalid"
    | "provider_command_error"
    | "configuration_invalid"
    | "dry_run_exceeded";
  providerAvailable: boolean;
};

export type RateLimitProvider = {
  name: RateLimitProviderName;
  distributed: boolean;
  check(input: RateLimitCheckInput): Promise<RateLimitResult>;
  resetForTesting?(): void;
};

export type RateLimitDecision = RateLimitResult & {
  headers: Record<string, string>;
  dryRun: boolean;
  failOpen: boolean;
  clientIpSource: string;
};
