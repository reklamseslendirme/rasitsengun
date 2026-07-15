import { isIP } from "node:net";
import { getRateLimitConfig } from "@/lib/rate-limit/config";

export type HeaderReader = Headers | {
  get(name: string): string | null;
};

export type ClientIpResult = {
  ip: string;
  source: "forwarded" | "real_ip" | "unknown";
  trustProxy: boolean;
  valid: boolean;
  reason?: "untrusted_proxy" | "invalid_header" | "missing";
};

export function getClientIp(headers: HeaderReader, env: Record<string, string | undefined> = process.env): ClientIpResult {
  const config = getRateLimitConfig(env);
  const trustProxy = config.trustProxy;
  const forwarded = headers.get("x-forwarded-for");
  const realIp = headers.get("x-real-ip");

  if (trustProxy) {
    const forwardedIp = firstValidForwardedIp(forwarded);
    if (forwardedIp) return { ip: forwardedIp, source: "forwarded", trustProxy, valid: true };
    const real = parseSingleIp(realIp);
    if (real) return { ip: real, source: "real_ip", trustProxy, valid: true };
    if (hasUnsafeIpHeader(forwarded) || hasUnsafeIpHeader(realIp)) {
      return { ip: "unknown", source: "unknown", trustProxy, valid: false, reason: "invalid_header" };
    }
  } else if (forwarded || realIp) {
    if (hasUnsafeIpHeader(forwarded) || hasUnsafeIpHeader(realIp)) {
      return { ip: "unknown", source: "unknown", trustProxy, valid: false, reason: "invalid_header" };
    }
    return { ip: "unknown", source: "unknown", trustProxy, valid: true, reason: "untrusted_proxy" };
  }

  return { ip: "unknown", source: "unknown", trustProxy, valid: true, reason: "missing" };
}

export function parseSingleIp(value: string | null | undefined) {
  if (!value || hasUnsafeIpHeader(value)) return null;
  const clean = stripPort(value.trim());
  return isIP(clean) ? clean : null;
}

function firstValidForwardedIp(value: string | null | undefined) {
  if (!value || hasUnsafeIpHeader(value)) return null;
  for (const part of value.split(",")) {
    const parsed = parseSingleIp(part.trim());
    if (parsed) return parsed;
  }
  return null;
}

function stripPort(value: string) {
  if (value.startsWith("[") && value.includes("]")) return value.slice(1, value.indexOf("]"));
  const colonCount = (value.match(/:/g) ?? []).length;
  if (colonCount === 1 && /^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) return value.slice(0, value.lastIndexOf(":"));
  return value;
}

function hasUnsafeIpHeader(value: string | null | undefined) {
  return Boolean(value && (value.length > 256 || /[\u0000-\u001F\u007F]/.test(value)));
}
