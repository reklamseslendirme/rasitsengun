import { createHmac } from "node:crypto";
import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { rateLimitHashSecret, getRateLimitConfig } from "@/lib/rate-limit/config";
import type { RateLimitPolicy } from "@/lib/rate-limit/types";

export type RateLimitKeyPart = string | number | boolean | null | undefined;

export function buildRateLimitKey(input: {
  policy: RateLimitPolicy;
  parts: Record<string, RateLimitKeyPart>;
  env?: Record<string, string | undefined>;
}) {
  const env = input.env ?? process.env;
  const config = getRateLimitConfig(env);
  const runtime = classifyRuntimeEnvironment(env);
  const normalized = Object.entries(input.parts)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== "")
    .map(([key, value]) => `${safeLabel(key)}=${hashPart(String(value), env)}`)
    .sort()
    .join(".");
  const digest = hashPart(`${input.policy.id}.${runtime}.${normalized || "anonymous"}`, env);
  return `${config.prefix}:${runtime}:${input.policy.id}:${digest.slice(0, 40)}`;
}

export function hashIdentity(value: RateLimitKeyPart, env: Record<string, string | undefined> = process.env) {
  return hashPart(String(value ?? "unknown").trim().toLowerCase(), env);
}

export function normalizeIdentity(value: RateLimitKeyPart) {
  return String(value ?? "unknown").trim().toLowerCase().replace(/\s+/g, " ");
}

function hashPart(value: string, env: Record<string, string | undefined>) {
  return createHmac("sha256", rateLimitHashSecret(env)).update(value).digest("hex");
}

function safeLabel(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 40);
}
