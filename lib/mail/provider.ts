import "server-only";

import { getMailProviderName, getMailProviderStatus, readSmtpMailConfig } from "@/lib/mail/config";
import { MockMailProvider } from "@/lib/mail/mock-provider";
import { SmtpMailProvider } from "@/lib/mail/smtp-provider";
import type { MailProvider } from "@/lib/mail/types";

export function createMailProvider(): MailProvider {
  const provider = getMailProviderName();
  const smtpConfig = readSmtpMailConfig();

  if (provider === "SMTP" && smtpConfig) {
    return new SmtpMailProvider(smtpConfig);
  }

  return new MockMailProvider();
}

export { getMailProviderStatus };
