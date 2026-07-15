import path from "node:path";
import { redactText } from "@/lib/security/redact";

const maxTextLength = 500;
const sensitiveQueryKeys = /(token|secret|password|key|credential|code|session|jwt|cookie|authorization)/i;
const absolutePathPattern = /([A-Za-z]:\\[^"'`\s]+|\/(?:Users|home|var|tmp|etc|mnt)\/[^"'`\s]+)/g;

export function redactObservabilityValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return truncate(redactUrl(redactText(value).replace(absolutePathPattern, "[redacted-path]")));
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactObservabilityValue(item, seen));
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactObservabilityValue(value.message, seen),
      stack: redactObservabilityValue(value.stack, seen)
    };
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).slice(0, 50).map(([key, item]) => [
        key,
        isSensitiveKey(key) ? "[REDACTED]" : redactObservabilityValue(maskPathLikeValue(key, item), seen)
      ])
    );
  }
  return "[Unsupported]";
}

function isSensitiveKey(key: string) {
  return /(authorization|cookie|secret|password|token|private|access_key|api_key|credential|database_url|direct_url|smtp_password|openai|session|jwt|body|content|raw|documentText|messageText|fileName|absolutePath|storageKey)/i.test(key);
}

function maskPathLikeValue(key: string, value: unknown) {
  if (typeof value === "string" && /(path|file|storage)/i.test(key)) {
    if (path.isAbsolute(value) || value.includes("\\") || value.includes("../")) return "[redacted-path]";
  }
  return value;
}

function truncate(value: string) {
  return value.length > maxTextLength ? `${value.slice(0, maxTextLength)}...[truncated]` : value;
}

function redactUrl(value: string) {
  return value.replace(/https?:\/\/[^\s"'`]+/gi, (match) => {
    try {
      const url = new URL(match);
      url.username = "";
      url.password = "";
      for (const key of Array.from(url.searchParams.keys())) {
        if (sensitiveQueryKeys.test(key)) url.searchParams.set(key, "[REDACTED]");
      }
      return url.toString();
    } catch {
      return match;
    }
  });
}
