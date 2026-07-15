import { z } from "zod";
import type { MailInput } from "@/lib/mail/types";

const emailSchema = z.string().email().max(254);
const unsafeHeaderPattern = /[\r\n\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const multiAddressPattern = /[,;]/;

export class MailValidationError extends Error {
  constructor(
    message: string,
    readonly code: "invalid_email" | "invalid_header" | "invalid_body" | "recipient_blocked",
    readonly fieldName: string
  ) {
    super(message);
    this.name = "MailValidationError";
  }
}

export function validateMailInput(input: MailInput): MailInput {
  return {
    to: validateEmail(input.to, "to"),
    cc: validateEmailList(input.cc, "cc"),
    bcc: validateEmailList(input.bcc, "bcc"),
    subject: validateHeaderValue(input.subject, "subject", 180),
    text: validateBody(input.text),
    html: input.html ? validateBody(input.html, 20_000) : undefined,
    replyTo: input.replyTo ? validateEmail(input.replyTo, "replyTo") : undefined,
    correlationId: input.correlationId ? validateHeaderValue(input.correlationId, "correlationId", 120) : undefined
  };
}

export function validateEmail(value: string, fieldName = "email") {
  const clean = validateHeaderValue(value, fieldName, 254).trim();
  if (multiAddressPattern.test(clean) || /^javascript:/i.test(clean)) {
    throw new MailValidationError(`Invalid ${fieldName}.`, "invalid_email", fieldName);
  }
  const parsed = emailSchema.safeParse(clean);
  if (!parsed.success) throw new MailValidationError(`Invalid ${fieldName}.`, "invalid_email", fieldName);
  return parsed.data.toLowerCase();
}

export function validateEmailList(value: string[] | undefined, fieldName = "email") {
  if (!value?.length) return undefined;
  if (value.length > 10) throw new MailValidationError(`Invalid ${fieldName}.`, "invalid_email", fieldName);
  return value.map((item, index) => validateEmail(item, `${fieldName}[${index}]`));
}

export function validateHeaderValue(value: string, fieldName = "header", max = 300) {
  const clean = String(value ?? "").trim();
  if (!clean || clean.length > max || unsafeHeaderPattern.test(clean)) {
    throw new MailValidationError(`Invalid ${fieldName}.`, "invalid_header", fieldName);
  }
  return clean;
}

export function optionalHeaderValue(value: string | undefined, max = 300) {
  if (!value?.trim()) return undefined;
  return validateHeaderValue(value, "header", max);
}

function validateBody(value: string, max = 10_000) {
  const clean = String(value ?? "").trim();
  if (!clean || clean.length > max || /\x00/.test(clean)) {
    throw new MailValidationError("Invalid mail body.", "invalid_body", "body");
  }
  return clean;
}

export type MailRecipientGuard = {
  enabled: boolean;
  configured: boolean;
  wildcardAllowed: boolean;
  wildcardRejected: boolean;
  entries: string[];
};

export function parseRecipientAllowlist(value: string | undefined, environment = process.env.APP_ENV ?? process.env.NODE_ENV ?? "local"): MailRecipientGuard {
  const entries = String(value ?? "")
    .split(/[,\s;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const productionLike = ["production", "staging"].includes(environment.trim().toLowerCase());
  const wildcardAllowed = entries.includes("*") && !productionLike;
  const safeEntries = entries.filter((entry) => entry !== "*");
  return {
    enabled: safeEntries.length > 0 || entries.includes("*"),
    configured: safeEntries.length > 0 || wildcardAllowed,
    wildcardAllowed,
    wildcardRejected: entries.includes("*") && !wildcardAllowed,
    entries: safeEntries
  };
}

export function assertRecipientsAllowed(input: MailInput, guard: MailRecipientGuard, fieldName = "recipient") {
  if (!guard.enabled || !guard.configured) {
    throw new MailValidationError("Recipient allowlist is not configured.", "recipient_blocked", fieldName);
  }
  if (guard.wildcardAllowed) return;
  const recipients = [input.to, ...(input.cc ?? []), ...(input.bcc ?? [])].map((item) => validateEmail(item, fieldName));
  for (const recipient of recipients) {
    if (!isAllowedRecipient(recipient, guard.entries)) {
      throw new MailValidationError("Recipient is outside the configured allowlist.", "recipient_blocked", fieldName);
    }
  }
}

export function isAllowedRecipient(recipient: string, entries: string[]) {
  const clean = validateEmail(recipient, "recipient");
  const domain = clean.split("@")[1] ?? "";
  return entries.some((entry) => {
    if (entry.startsWith("@")) return domain === entry.slice(1);
    if (entry.includes("@")) return clean === entry;
    return domain === entry;
  });
}
