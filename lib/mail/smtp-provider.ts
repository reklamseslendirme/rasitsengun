import "server-only";

import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { SmtpMailConfig } from "@/lib/mail/config";
import { operationEventTypes } from "@/lib/observability/events";
import { captureEvent } from "@/lib/observability/reporter";
import { assertRecipientsAllowed, MailValidationError, validateMailInput } from "@/lib/mail/validation";
import type { MailInput, MailProvider } from "@/lib/mail/types";

export class SmtpMailProvider implements MailProvider {
  private readonly transporter: nodemailer.Transporter<SMTPTransport.SentMessageInfo>;

  constructor(private readonly config: SmtpMailConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: config.requireTls,
      connectionTimeout: config.timeoutMs,
      greetingTimeout: config.timeoutMs,
      socketTimeout: config.timeoutMs,
      auth: config.user && config.password ? {
        user: config.user,
        pass: config.password
      } : undefined
    });
  }

  async sendMail(input: MailInput) {
    let safeInput: MailInput;
    try {
      safeInput = validateMailInput(input);
      if (this.config.environment !== "production" || this.config.recipientAllowlist.enabled) {
        assertRecipientsAllowed(safeInput, this.config.recipientAllowlist);
      }
    } catch (error) {
      await reportMailFailure(error, input.correlationId, error instanceof MailValidationError ? error.code : "mail_validation_failed");
      throw error;
    }

    try {
      const result = await this.transporter.sendMail({
        to: safeInput.to,
        cc: safeInput.cc,
        bcc: safeInput.bcc,
        from: {
          name: this.config.fromName,
          address: this.config.fromAddress
        },
        replyTo: safeInput.replyTo ?? this.config.replyTo,
        subject: safeInput.subject,
        text: safeInput.text,
        html: safeInput.html,
        headers: safeInput.correlationId ? { "X-Correlation-Id": safeInput.correlationId } : undefined
      });

      await captureEvent({
        eventType: operationEventTypes.mailSendSucceeded,
        category: "mail",
        severity: "info",
        operation: "send",
        outcome: "success",
        provider: "SMTP",
        requestId: safeInput.correlationId,
        metadata: { provider: "SMTP", hasHtml: Boolean(safeInput.html), ccCount: safeInput.cc?.length ?? 0, bccCount: safeInput.bcc?.length ?? 0 }
      });

      return {
        ok: true,
        provider: "SMTP" as const,
        messageId: result.messageId
      };
    } catch (error) {
      await reportMailFailure(error, safeInput.correlationId, classifySendError(error));
      throw error;
    }
  }

  async testConnection() {
    const startedAt = Date.now();
    try {
      await this.transporter.verify();
      return {
        ok: true,
        provider: "SMTP" as const,
        code: "smtp_ok",
        message: "SMTP bağlantısı doğrulandı.",
        latencyMs: Date.now() - startedAt
      };
    } catch {
      await captureEvent({
        eventType: operationEventTypes.mailProviderUnavailable,
        category: "mail",
        severity: "error",
        operation: "test_connection",
        outcome: "failure",
        provider: "SMTP",
        metadata: { provider: "SMTP", errorCategory: "provider_unavailable" }
      });
      return {
        ok: false,
        provider: "SMTP" as const,
        code: "smtp_failed",
        message: "SMTP bağlantısı doğrulanamadı.",
        latencyMs: Date.now() - startedAt
      };
    }
  }
}

async function reportMailFailure(error: unknown, correlationId: string | undefined, errorCategory: string) {
  const eventType =
    errorCategory === "recipient_blocked" ? operationEventTypes.mailRecipientBlocked :
    errorCategory === "invalid_header" ? operationEventTypes.mailInvalidHeader :
    errorCategory === "timeout" ? operationEventTypes.mailTimeout :
    errorCategory === "rejected" ? operationEventTypes.mailRejected :
    operationEventTypes.mailSendFailed;
  await captureEvent({
    eventType,
    category: "mail",
    severity: errorCategory === "recipient_blocked" || errorCategory === "invalid_header" ? "warning" : "error",
    operation: "send",
    outcome: errorCategory === "recipient_blocked" || errorCategory === "invalid_header" ? "rejected" : "failure",
    provider: "SMTP",
    requestId: correlationId,
    errorCode: errorCategory,
    metadata: { provider: "SMTP", errorCategory }
  });
  void error;
}

function classifySendError(error: unknown) {
  if (error instanceof MailValidationError) return error.code;
  const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
  const message = error instanceof Error ? error.message : "";
  if (/timeout|ETIMEDOUT|ESOCKET/i.test(`${code} ${message}`)) return "timeout";
  if (/rejected|550|553|554/i.test(`${code} ${message}`)) return "rejected";
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET/i.test(`${code} ${message}`)) return "provider_unavailable";
  return "mail_send_failed";
}
