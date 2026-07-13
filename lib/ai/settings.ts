import "server-only";

import { Prisma } from "@prisma/client";
import { db } from "@/lib/db/prisma";

export const AI_PROVIDER_SETTING_KEY = "openai.provider";
export const DEFAULT_AI_MODEL = "gpt-4.1-mini";
export const MAX_OUTPUT_TOKEN_LIMIT = 4000;
export const MAX_TIMEOUT_MS = 30000;
export const MAX_RETRY_COUNT = 2;

export type AIProviderName = "mock" | "openai";

export type AIProviderSettings = {
  provider: AIProviderName;
  encryptedCredential: string | null;
  credentialIv: string | null;
  credentialAuthTag: string | null;
  credentialPreview: string | null;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  retryCount: number;
  contentEnabled: boolean;
  assistantEnabled: boolean;
  ragEnabled: boolean;
  lastTestedAt: string | null;
  lastTestSucceeded: boolean | null;
  lastTestLatencyMs: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
};

export function defaultAIProviderSettings(): AIProviderSettings {
  return {
    provider: "mock",
    encryptedCredential: null,
    credentialIv: null,
    credentialAuthTag: null,
    credentialPreview: null,
    model: DEFAULT_AI_MODEL,
    temperature: 0.2,
    maxOutputTokens: 1200,
    timeoutMs: 12000,
    retryCount: 0,
    contentEnabled: false,
    assistantEnabled: false,
    ragEnabled: false,
    lastTestedAt: null,
    lastTestSucceeded: null,
    lastTestLatencyMs: null,
    lastErrorCode: null,
    lastErrorMessage: null
  };
}

export async function getAIProviderSettings() {
  const setting = await db.aISetting.findUnique({ where: { key: AI_PROVIDER_SETTING_KEY } });
  return normalizeAIProviderSettings(setting?.value);
}

export async function saveAIProviderSettings(settings: AIProviderSettings) {
  return db.aISetting.upsert({
    where: { key: AI_PROVIDER_SETTING_KEY },
    update: {
      value: settings as unknown as Prisma.InputJsonValue,
      group: "ai",
      isSecret: Boolean(settings.encryptedCredential)
    },
    create: {
      key: AI_PROVIDER_SETTING_KEY,
      value: settings as unknown as Prisma.InputJsonValue,
      group: "ai",
      isSecret: Boolean(settings.encryptedCredential)
    }
  });
}

export function normalizeAIProviderSettings(value: Prisma.JsonValue | undefined | null): AIProviderSettings {
  const defaults = defaultAIProviderSettings();
  if (!isRecord(value)) return defaults;

  const provider = value.provider === "openai" ? "openai" : "mock";
  return {
    provider,
    encryptedCredential: textOrNull(value.encryptedCredential),
    credentialIv: textOrNull(value.credentialIv),
    credentialAuthTag: textOrNull(value.credentialAuthTag),
    credentialPreview: textOrNull(value.credentialPreview),
    model: boundedText(value.model, defaults.model, 120),
    temperature: clampNumber(value.temperature, defaults.temperature, 0, 1),
    maxOutputTokens: clampInteger(value.maxOutputTokens, defaults.maxOutputTokens, 64, MAX_OUTPUT_TOKEN_LIMIT),
    timeoutMs: clampInteger(value.timeoutMs, defaults.timeoutMs, 1000, MAX_TIMEOUT_MS),
    retryCount: clampInteger(value.retryCount, defaults.retryCount, 0, MAX_RETRY_COUNT),
    contentEnabled: Boolean(value.contentEnabled),
    assistantEnabled: Boolean(value.assistantEnabled),
    ragEnabled: Boolean(value.ragEnabled),
    lastTestedAt: textOrNull(value.lastTestedAt),
    lastTestSucceeded: typeof value.lastTestSucceeded === "boolean" ? value.lastTestSucceeded : null,
    lastTestLatencyMs: typeof value.lastTestLatencyMs === "number" ? value.lastTestLatencyMs : null,
    lastErrorCode: textOrNull(value.lastErrorCode),
    lastErrorMessage: textOrNull(value.lastErrorMessage)
  };
}

export function hasStoredCredential(settings: Pick<AIProviderSettings, "encryptedCredential" | "credentialIv" | "credentialAuthTag">) {
  return Boolean(settings.encryptedCredential && settings.credentialIv && settings.credentialAuthTag);
}

export function maskCredential(value: string) {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return "********";
  return `${trimmed.slice(0, 3)}...${trimmed.slice(-4)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function textOrNull(value: unknown) {
  return typeof value === "string" && value.trim().length ? value.trim() : null;
}

function boundedText(value: unknown, fallback: string, max: number) {
  const text = textOrNull(value);
  return text ? text.slice(0, max) : fallback;
}

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

function clampInteger(value: unknown, fallback: number, min: number, max: number) {
  return Math.round(clampNumber(value, fallback, min, max));
}
