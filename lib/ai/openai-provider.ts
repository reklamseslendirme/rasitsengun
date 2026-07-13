import "server-only";

import OpenAI from "openai";
import type { AIProviderResponse } from "@/lib/ai/provider";
import type { GeneratedContentDraft } from "@/lib/ai/content-provider";
import type { AIProviderSettings } from "@/lib/ai/settings";
import { MAX_RETRY_COUNT, MAX_TIMEOUT_MS } from "@/lib/ai/settings";

const CONNECTION_TEST_MAX_OUTPUT_TOKENS = 16;

export type OpenAIConnectionTestResult = {
  ok: boolean;
  provider: "openai";
  model: string;
  latencyMs: number;
  testedAt: string;
  errorCode: string | null;
  errorMessage: string | null;
};

export class OpenAIProvider {
  private client: OpenAI;
  private model: string;

  constructor(input: { apiKey: string; settings: Pick<AIProviderSettings, "model" | "timeoutMs" | "retryCount"> }) {
    this.model = input.settings.model;
    this.client = new OpenAI({
      apiKey: input.apiKey,
      timeout: Math.min(input.settings.timeoutMs, MAX_TIMEOUT_MS),
      maxRetries: Math.min(input.settings.retryCount, MAX_RETRY_COUNT)
    });
  }

  async testConnection(): Promise<OpenAIConnectionTestResult> {
    const startedAt = Date.now();
    try {
      await this.client.responses.create({
        model: this.model,
        input: "Reply with only: ok",
        temperature: 0,
        max_output_tokens: CONNECTION_TEST_MAX_OUTPUT_TOKENS
      });

      return {
        ok: true,
        provider: "openai",
        model: this.model,
        latencyMs: Date.now() - startedAt,
        testedAt: new Date().toISOString(),
        errorCode: null,
        errorMessage: null
      };
    } catch (error) {
      return {
        ok: false,
        provider: "openai",
        model: this.model,
        latencyMs: Date.now() - startedAt,
        testedAt: new Date().toISOString(),
        ...safeOpenAIError(error)
      };
    }
  }

  async generateContentDraft(): Promise<GeneratedContentDraft> {
    throw new Error("OpenAI content generation is prepared but not enabled in this phase.");
  }

  async generateAssistantReply(): Promise<AIProviderResponse> {
    throw new Error("OpenAI assistant replies are prepared but not enabled in this phase.");
  }

  async generateStructuredResponse<T>(): Promise<T> {
    throw new Error("OpenAI structured responses are prepared but not enabled in this phase.");
  }
}

function safeOpenAIError(error: unknown): Pick<OpenAIConnectionTestResult, "errorCode" | "errorMessage"> {
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const status = typeof record.status === "number" ? record.status : null;
  const code = typeof record.code === "string" ? record.code : null;
  const type = typeof record.type === "string" ? record.type : null;
  const message = typeof record.message === "string" ? record.message : "OpenAI bağlantı testi başarısız oldu.";
  const safeCode = code || type || (status ? `http_${status}` : "openai_error");

  return {
    errorCode: safeCode.slice(0, 80),
    errorMessage: safeMessage(message, status)
  };
}

function safeMessage(message: string, status: number | null) {
  if (status === 401) return "API anahtarı doğrulanamadı.";
  if (status === 404) return "Model bulunamadı veya bu anahtar için erişilebilir değil.";
  if (status === 429) return "OpenAI rate limit veya kota sınırı nedeniyle test başarısız oldu.";
  if (status && status >= 500) return "OpenAI servisinden geçici hata döndü.";
  return message.replace(/sk-[A-Za-z0-9_-]+/g, "sk-***").slice(0, 240);
}
