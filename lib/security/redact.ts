const secretKeyPattern = /(AUTHORIZATION|COOKIE|SECRET|PASSWORD|TOKEN|PRIVATE|ACCESS_KEY|API_KEY|CREDENTIAL|DATABASE_URL|DIRECT_URL|SMTP_PASSWORD|OPENAI|SESSION|JWT)/i;
const credentialUrlPattern = /\b(postgres(?:ql)?|mysql|mongodb|redis):\/\/[^@\s]+@[^)\]\s'"]+/gi;
const bearerPattern = /\bBearer\s+[a-zA-Z0-9._~+/=-]+/gi;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const phonePattern = /(\+?90\s?)?0?5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}/g;
const tcPattern = /\b[1-9]\d{10}\b/g;
const absolutePathPattern = /([A-Za-z]:\\[^"'`\s]+|\/(?:Users|home|var|tmp|etc|mnt)\/[^"'`\s]+)/g;

export function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactValue(item, seen));
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).slice(0, 50).map(([key, item]) => [
      key,
      secretKeyPattern.test(key) ? "[REDACTED]" : redactValue(item, seen)
    ])
  );
}

export function redactText(value: string) {
  const redacted = value
    .replace(credentialUrlPattern, "$1://[REDACTED]")
    .replace(bearerPattern, "Bearer [REDACTED]")
    .replace(emailPattern, "[masked-email]")
    .replace(phonePattern, "[masked-phone]")
    .replace(tcPattern, "[masked-identity]")
    .replace(absolutePathPattern, "[redacted-path]");
  return redacted.length > 1000 ? `${redacted.slice(0, 1000)}...[truncated]` : redacted;
}
