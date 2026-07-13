import "server-only";

import { validateMailInput } from "@/lib/mail/validation";
import type { MailInput, MailProvider } from "@/lib/mail/types";

export class MockMailProvider implements MailProvider {
  async sendMail(input: MailInput) {
    const safeInput = validateMailInput(input);

    return {
      ok: true,
      provider: "MOCK" as const,
      messageId: `mock:${safeInput.correlationId ?? crypto.randomUUID()}`
    };
  }

  async testConnection() {
    return {
      ok: true,
      provider: "MOCK" as const,
      code: "mock_active",
      message: "E-posta provider yapılandırılmamış; mock mod aktif.",
      latencyMs: 0
    };
  }
}
