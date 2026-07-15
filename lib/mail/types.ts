export type MailProviderName = "MOCK" | "SMTP";

export type MailInput = {
  to: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  correlationId?: string;
};

export type MailSendResult = {
  ok: boolean;
  provider: MailProviderName;
  messageId?: string;
};

export type MailTestResult = {
  ok: boolean;
  provider: MailProviderName;
  code: string;
  message: string;
  latencyMs?: number;
};

export type MailProvider = {
  sendMail(input: MailInput): Promise<MailSendResult>;
  testConnection(): Promise<MailTestResult>;
};
