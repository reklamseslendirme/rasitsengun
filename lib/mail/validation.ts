import "server-only";

import { z } from "zod";
import type { MailInput } from "@/lib/mail/types";

const emailSchema = z.string().email().max(254);

export function validateMailInput(input: MailInput): MailInput {
  return {
    to: validateEmail(input.to, "to"),
    subject: validateHeaderValue(input.subject, "subject", 180),
    text: validateBody(input.text),
    html: input.html ? validateBody(input.html, 20_000) : undefined,
    replyTo: input.replyTo ? validateEmail(input.replyTo, "replyTo") : undefined,
    correlationId: input.correlationId ? validateHeaderValue(input.correlationId, "correlationId", 120) : undefined
  };
}

export function validateEmail(value: string, fieldName = "email") {
  const clean = validateHeaderValue(value, fieldName, 254).trim();
  const parsed = emailSchema.safeParse(clean);
  if (!parsed.success) throw new Error(`Invalid ${fieldName}.`);
  return parsed.data;
}

export function validateHeaderValue(value: string, fieldName = "header", max = 300) {
  const clean = String(value ?? "").trim();
  if (!clean || clean.length > max || /[\r\n]/.test(clean)) {
    throw new Error(`Invalid ${fieldName}.`);
  }
  return clean;
}

export function optionalHeaderValue(value: string | undefined, max = 300) {
  if (!value?.trim()) return undefined;
  return validateHeaderValue(value, "header", max);
}

function validateBody(value: string, max = 10_000) {
  const clean = String(value ?? "").trim();
  if (!clean || clean.length > max) throw new Error("Invalid mail body.");
  return clean;
}
