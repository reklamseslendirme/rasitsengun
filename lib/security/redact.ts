const secretKeyPattern = /(AUTHORIZATION|COOKIE|SECRET|PASSWORD|TOKEN|PRIVATE|ACCESS_KEY|API_KEY|CREDENTIAL|DATABASE_URL|DIRECT_URL|SMTP_PASSWORD|OPENAI|SESSION|JWT)/i;
const credentialUrlPattern = /\b(postgres(?:ql)?|mysql|mongodb|redis):\/\/[^@\s]+@[^)\]\s'"]+/gi;
const bearerPattern = /\bBearer\s+[a-zA-Z0-9._~+/=-]+/gi;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const phonePattern = /(\+?90\s?)?0?5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}/g;
const tcPattern = /\b[1-9]\d{10}\b/g;

export function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (!value || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      secretKeyPattern.test(key) ? "[REDACTED]" : redactValue(item)
    ])
  );
}

export function redactText(value: string) {
  return value
    .replace(credentialUrlPattern, "$1://[REDACTED]")
    .replace(bearerPattern, "Bearer [REDACTED]")
    .replace(emailPattern, "[masked-email]")
    .replace(phonePattern, "[masked-phone]")
    .replace(tcPattern, "[masked-identity]");
}
