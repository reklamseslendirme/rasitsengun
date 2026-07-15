import type { AppRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { classifyRuntimeEnvironment, isProductionRuntime, shouldDisableIndexing } from "@/lib/config/runtime-environment";
import { requestIdHeaderName } from "@/lib/security/request-id";

export type SecurityHeaderContext = {
  pathname: string;
  requestId: string;
  env?: Record<string, string | undefined>;
};

export function applySecurityHeaders(headers: Headers, context: SecurityHeaderContext) {
  const runtime = classifyRuntimeEnvironment(context.env);
  headers.set(requestIdHeaderName, context.requestId);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()");
  headers.set("x-frame-options", "DENY");
  headers.set("cross-origin-opener-policy", "same-origin");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("content-security-policy", buildContentSecurityPolicy(runtime));

  if (isProductionRuntime(context.env)) {
    headers.set("strict-transport-security", "max-age=15552000");
  }

  if (shouldDisableIndexing(context.env) || isPrivatePath(context.pathname)) {
    headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  }

  if (isNoStorePath(context.pathname)) {
    headers.set("cache-control", "no-store");
  }
}

export function buildContentSecurityPolicy(runtime: AppRuntimeEnvironment) {
  const scriptSrc = runtime === "production" ? "'self'" : "'self' 'unsafe-eval'";
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests"
  ].join("; ");
}

export function isPrivatePath(pathname: string) {
  return [
    "/admin",
    "/panel",
    "/giris",
    "/cikis",
    "/api",
    "/uploads"
  ].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function isNoStorePath(pathname: string) {
  return isPrivatePath(pathname) ||
    pathname.includes("/download") ||
    pathname.includes("/export") ||
    pathname.startsWith("/api/health");
}
