import "server-only";

import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { SmtpMailConfig } from "@/lib/mail/config";
import { validateMailInput } from "@/lib/mail/validation";
import type { MailInput, MailProvider } from "@/lib/mail/types";

export class SmtpMailProvider implements MailProvider {
  private readonly transporter: nodemailer.Transporter<SMTPTransport.SentMessageInfo>;

  constructor(private readonly config: SmtpMailConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.password
      }
    });
  }

  async sendMail(input: MailInput) {
    const safeInput = validateMailInput(input);
    const result = await this.transporter.sendMail({
      to: safeInput.to,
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

    return {
      ok: true,
      provider: "SMTP" as const,
      messageId: result.messageId
    };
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
