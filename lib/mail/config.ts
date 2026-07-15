import { siteConfig } from "@/config/site";
import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { optionalHeaderValue, parseRecipientAllowlist, validateEmail } from "@/lib/mail/validation";
import type { MailProviderName } from "@/lib/mail/types";

export type SmtpMailConfig = {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  user?: string;
  password?: string;
  fromName: string;
  fromAddress: string;
  replyTo?: string;
  timeoutMs: number;
  recipientAllowlist: ReturnType<typeof parseRecipientAllowlist>;
  environment: ReturnType<typeof classifyRuntimeEnvironment>;
};

export type MailProviderStatus = {
  requestedProvider: MailProviderName;
  effectiveProvider: MailProviderName;
  smtpConfigured: boolean;
  smtpAuthConfigured: boolean;
  mailTlsRequired: boolean;
  recipientGuard: "configured" | "missing" | "wildcard_rejected" | "not_required";
  disposableAcceptancePassed: boolean;
};

export function getMailProviderName(envRecord: Record<string, string | undefined> = process.env): MailProviderName {
  const value = (envRecord.MAIL_PROVIDER ?? "MOCK").trim().toUpperCase();
  if (value === "MOCK" || value === "SMTP") return value;
  throw new Error("Unsupported MAIL_PROVIDER. Use MOCK or SMTP.");
}

export function readSmtpMailConfig(envRecord: Record<string, string | undefined> = process.env): SmtpMailConfig | null {
  const read = (name: string) => env(envRecord, name);
  const host = read("SMTP_HOST");
  const port = Number(read("SMTP_PORT"));
  const user = read("SMTP_USER");
  const password = read("SMTP_PASSWORD");
  const fromAddress = read("MAIL_FROM_ADDRESS");

  if (!host || !port || !fromAddress) return null;
  const environment = classifyRuntimeEnvironment(envRecord);
  const secure = read("SMTP_SECURE") === "true";
  const requireTls = read("SMTP_REQUIRE_TLS") === "true";

  return {
    host,
    port,
    secure,
    requireTls,
    user,
    password,
    fromName: optionalHeaderValue(read("MAIL_FROM_NAME"), 120) ?? siteConfig.name,
    fromAddress: validateEmail(fromAddress, "MAIL_FROM_ADDRESS"),
    replyTo: read("MAIL_REPLY_TO") ? validateEmail(read("MAIL_REPLY_TO") ?? "", "MAIL_REPLY_TO") : undefined,
    timeoutMs: numberEnv(envRecord, "SMTP_TIMEOUT_MS", 5_000),
    recipientAllowlist: parseRecipientAllowlist(read("MAIL_RECIPIENT_ALLOWLIST"), read("APP_ENV") ?? environment),
    environment
  };
}

export function getMailProviderStatus(envRecord: Record<string, string | undefined> = process.env): MailProviderStatus {
  const requestedProvider = getMailProviderName(envRecord);
  const smtpConfig = readSmtpMailConfig(envRecord);
  const effectiveProvider = requestedProvider === "SMTP" && smtpConfig ? "SMTP" : "MOCK";

  return {
    requestedProvider,
    effectiveProvider,
    smtpConfigured: Boolean(smtpConfig),
    smtpAuthConfigured: Boolean(smtpConfig?.user && smtpConfig.password),
    mailTlsRequired: Boolean(smtpConfig?.secure || smtpConfig?.requireTls),
    recipientGuard: recipientGuardStatus(smtpConfig),
    disposableAcceptancePassed: envRecord.MAIL_DISPOSABLE_ACCEPTANCE_PASSED === "true"
  };
}

export function defaultMailRecipient() {
  const recipient = env(process.env, "MAIL_REPLY_TO") || env(process.env, "MAIL_FROM_ADDRESS") || siteConfig.email;
  return validateEmail(recipient, "defaultRecipient");
}

function env(envRecord: Record<string, string | undefined>, name: string) {
  return envRecord[name]?.trim() || undefined;
}

function numberEnv(envRecord: Record<string, string | undefined>, name: string, fallback: number) {
  const value = Number(envRecord[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function recipientGuardStatus(config: SmtpMailConfig | null): MailProviderStatus["recipientGuard"] {
  if (!config) return "not_required";
  if (config.recipientAllowlist.wildcardRejected) return "wildcard_rejected";
  if (config.environment === "production") return config.recipientAllowlist.configured ? "configured" : "not_required";
  return config.recipientAllowlist.configured ? "configured" : "missing";
}
