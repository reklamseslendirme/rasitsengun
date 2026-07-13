import "server-only";

import OpenAI from "openai";
import type { AIProviderSettings } from "@/lib/ai/settings";
import { hasStoredCredential } from "@/lib/ai/settings";
import { validateVector } from "@/lib/ai/vector-utils";

export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
export const DEFAULT_EMBEDDING_DIMENSION = 1536;
export const DEFAULT_EMBEDDING_TIMEOUT_MS = 12000;
export const DEFAULT_EMBEDDING_BATCH_SIZE = 32;

export type EmbeddingProviderName = "none" | "openai";
export type EmbeddingUsageMode = "disabled" | "shadow" | "active" | "test";
export type EmbeddingProviderErrorCategory =
  | "provider_disabled"
  | "missing_credential"
  | "invalid_input"
  | "dimension_mismatch"
  | "provider_timeout"
  | "rate_limit"
  | "auth_error"
  | "network_error"
  | "provider_unavailable"
  | "provider_error";

export type EmbeddingProviderConfig = {
  provider: EmbeddingProviderName;
  model: string;
  dimension: number;
  timeoutMs: number;
  batchSize: number;
  semanticRetrievalEnabled: boolean;
  usageMode: EmbeddingUsageMode;
};

export type EmbeddingProviderReadiness =
  | { ready: true; provider: EmbeddingProviderName; model: string; dimension: number; usageMode: EmbeddingUsageMode }
  | { ready: false; provider: EmbeddingProviderName; reason: EmbeddingProviderErrorCategory; usageMode: EmbeddingUsageMode };

export type EmbeddingResult = {
  embedding: number[];
  model: string;
  dimension: number;
};

export interface EmbeddingProvider {
  readonly name: EmbeddingProviderName;
  readonly model: string;
  readonly dimension: number;
  readonly usageMode: EmbeddingUsageMode;
  readiness(): EmbeddingProviderReadiness;
  embedText(text: string): Promise<EmbeddingResult>;
  embedBatch(texts: string[]): Promise<EmbeddingResult[]>;
}

export class DisabledEmbeddingProvider implements EmbeddingProvider {
  readonly name = "none" as const;
  readonly model: string;
  readonly dimension: number;
  readonly usageMode = "disabled" as const;

  constructor(config: Pick<EmbeddingProviderConfig, "model" | "dimension"> = defaultEmbeddingProviderConfig()) {
    this.model = config.model;
    this.dimension = config.dimension;
  }

  readiness(): EmbeddingProviderReadiness {
    return {
      ready: false,
      provider: this.name,
      reason: "provider_disabled",
      usageMode: this.usageMode
    };
  }

  async embedText(): Promise<EmbeddingResult> {
    throw new Error("Embedding provider is disabled.");
  }

  async embedBatch(): Promise<EmbeddingResult[]> {
    throw new Error("Embedding provider is disabled.");
  }
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai" as const;
  readonly model: string;
  readonly dimension: number;
  readonly usageMode: EmbeddingUsageMode;
  private readonly client: OpenAI;
  private readonly batchSize: number;

  constructor(input: { apiKey: string; config: EmbeddingProviderConfig }) {
    this.model = input.config.model;
    this.dimension = input.config.dimension;
    this.usageMode = input.config.usageMode;
    this.batchSize = input.config.batchSize;
    this.client = new OpenAI({
      apiKey: input.apiKey,
      timeout: input.config.timeoutMs,
      maxRetries: 0
    });
  }

  readiness(): EmbeddingProviderReadiness {
    return {
      ready: true,
      provider: this.name,
      model: this.model,
      dimension: this.dimension,
      usageMode: this.usageMode
    };
  }

  async embedText(text: string): Promise<EmbeddingResult> {
    const [result] = await this.embedBatch([text]);
    return result;
  }

  async embedBatch(texts: string[]): Promise<EmbeddingResult[]> {
    const cleanTexts = texts.map((text) => text.trim());
    if (!cleanTexts.length || cleanTexts.some((text) => !text)) {
      throw new EmbeddingProviderError("invalid_input", "Embedding input must contain non-empty text.");
    }
    if (cleanTexts.length > this.batchSize) {
      throw new EmbeddingProviderError("invalid_input", `Embedding batch size exceeds ${this.batchSize}.`);
    }

    const response = await this.client.embeddings.create({
      model: this.model,
      input: cleanTexts,
      dimensions: this.dimension
    });

    return response.data.map((item) => {
      const validation = validateVector(item.embedding, this.dimension);
      if (!validation.ok) {
        throw new EmbeddingProviderError("dimension_mismatch", `Invalid embedding vector: ${validation.error}`);
      }
      return {
        embedding: validation.vector,
        model: response.model,
        dimension: validation.dimension
      };
    });
  }
}

export class EmbeddingProviderError extends Error {
  readonly category: EmbeddingProviderErrorCategory;

  constructor(category: EmbeddingProviderErrorCategory, message: string) {
    super(message);
    this.name = "EmbeddingProviderError";
    this.category = category;
  }
}

export function defaultEmbeddingProviderConfig(): EmbeddingProviderConfig {
  return {
    provider: "none",
    model: DEFAULT_EMBEDDING_MODEL,
    dimension: DEFAULT_EMBEDDING_DIMENSION,
    timeoutMs: DEFAULT_EMBEDDING_TIMEOUT_MS,
    batchSize: DEFAULT_EMBEDDING_BATCH_SIZE,
    semanticRetrievalEnabled: false,
    usageMode: "disabled"
  };
}

export function embeddingConfigFromEnv(env: NodeJS.ProcessEnv = process.env): EmbeddingProviderConfig {
  const defaults = defaultEmbeddingProviderConfig();
  const semanticRetrievalEnabled = env.SEMANTIC_RETRIEVAL_ENABLED === "true";
  const provider = semanticRetrievalEnabled && env.EMBEDDING_PROVIDER?.toLowerCase() === "openai" ? "openai" : "none";

  return {
    provider,
    model: boundedText(env.EMBEDDING_MODEL, defaults.model, 120),
    dimension: boundedInteger(env.EMBEDDING_DIMENSION, defaults.dimension, 1, 4096),
    timeoutMs: boundedInteger(env.EMBEDDING_TIMEOUT_MS, defaults.timeoutMs, 1000, 30000),
    batchSize: boundedInteger(env.EMBEDDING_BATCH_SIZE, defaults.batchSize, 1, 128),
    semanticRetrievalEnabled,
    usageMode: provider === "openai" ? "shadow" : "disabled"
  };
}

export function embeddingReadinessFromAISettings(
  aiSettings: Pick<AIProviderSettings, "provider" | "ragEnabled" | "encryptedCredential" | "credentialIv" | "credentialAuthTag">,
  config: EmbeddingProviderConfig = embeddingConfigFromEnv()
): EmbeddingProviderReadiness {
  if (!config.semanticRetrievalEnabled || config.provider === "none") {
    return { ready: false, provider: "none", reason: "provider_disabled", usageMode: "disabled" };
  }
  if (aiSettings.provider !== "openai" || !aiSettings.ragEnabled || !hasStoredCredential(aiSettings)) {
    return { ready: false, provider: config.provider, reason: "missing_credential", usageMode: config.usageMode };
  }
  return {
    ready: true,
    provider: config.provider,
    model: config.model,
    dimension: config.dimension,
    usageMode: config.usageMode
  };
}

export function safeEmbeddingErrorCategory(error: unknown): EmbeddingProviderErrorCategory {
  if (error instanceof EmbeddingProviderError) return error.category;
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const status = typeof record.status === "number" ? record.status : null;
  const code = typeof record.code === "string" ? record.code.toLowerCase() : "";
  const name = typeof record.name === "string" ? record.name.toLowerCase() : "";
  const message = typeof record.message === "string" ? record.message.toLowerCase() : "";

  if (status === 401) return "auth_error";
  if (status === 429 || code.includes("rate")) return "rate_limit";
  if (status && status >= 500) return "provider_unavailable";
  if (code.includes("timeout") || name.includes("timeout") || message.includes("timeout")) return "provider_timeout";
  if (message.includes("network") || code.includes("econn") || code.includes("fetch")) return "network_error";
  return "provider_error";
}

function boundedText(value: unknown, fallback: string, maxLength: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : fallback;
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}
