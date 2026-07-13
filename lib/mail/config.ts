import "server-only";

import { siteConfig } from "@/config/site";
import { optionalHeaderValue, validateEmail } from "@/lib/mail/validation";
import type { MailProviderName } from "@/lib/mail/types";

export type SmtpMailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  fromName: string;
  fromAddress: string;
  replyTo?: string;
};

export type MailProviderStatus = {
  requestedProvider: MailProviderName;
  effectiveProvider: MailProviderName;
  smtpConfigured: boolean;
  fromAddress: string;
  defaultRecipient: string;
};

export function getMailProviderName(): MailProviderName {
  const value = (process.env.MAIL_PROVIDER ?? "MOCK").trim().toUpperCase();
  if (value === "MOCK" || value === "SMTP") return value;
  throw new Error("Unsupported MAIL_PROVIDER. Use MOCK or SMTP.");
}

export function readSmtpMailConfig(): SmtpMailConfig | null {
  const host = env("SMTP_HOST");
  const port = Number(env("SMTP_PORT"));
  const user = env("SMTP_USER");
  const password = env("SMTP_PASSWORD");
  const fromAddress = env("MAIL_FROM_ADDRESS");

  if (!host || !port || !user || !password || !fromAddress) return null;

  return {
    host,
    port,
    secure: env("SMTP_SECURE") === "true",
    user,
    password,
    fromName: optionalHeaderValue(env("MAIL_FROM_NAME"), 120) ?? siteConfig.name,
    fromAddress: validateEmail(fromAddress, "MAIL_FROM_ADDRESS"),
    replyTo: env("MAIL_REPLY_TO") ? validateEmail(env("MAIL_REPLY_TO") ?? "", "MAIL_REPLY_TO") : undefined
  };
}

export function getMailProviderStatus(): MailProviderStatus {
  const requestedProvider = getMailProviderName();
  const smtpConfig = readSmtpMailConfig();
  const effectiveProvider = requestedProvider === "SMTP" && smtpConfig ? "SMTP" : "MOCK";

  return {
    requestedProvider,
    effectiveProvider,
    smtpConfigured: Boolean(smtpConfig),
    fromAddress: smtpConfig?.fromAddress ?? siteConfig.email,
    defaultRecipient: defaultMailRecipient()
  };
}

export function defaultMailRecipient() {
  const recipient = env("MAIL_REPLY_TO") || env("MAIL_FROM_ADDRESS") || siteConfig.email;
  return validateEmail(recipient, "defaultRecipient");
}

function env(name: string) {
  return process.env[name]?.trim() || undefined;
}
