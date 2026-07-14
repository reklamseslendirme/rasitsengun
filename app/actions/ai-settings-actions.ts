"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth/session";
import { assertEncryptionKeyAvailable, CredentialEncryptionError, decryptCredential, encryptCredential } from "@/lib/ai/credentials";
import { OpenAIProvider } from "@/lib/ai/openai-provider";
import {
  DEFAULT_AI_MODEL,
  MAX_OUTPUT_TOKEN_LIMIT,
  MAX_RETRY_COUNT,
  MAX_TIMEOUT_MS,
  getAIProviderSettings,
  hasStoredCredential,
  maskCredential,
  saveAIProviderSettings,
  type AIProviderSettings
} from "@/lib/ai/settings";
import { writeAuditLog } from "@/lib/security/audit";
import { isPresentationRequest } from "@/lib/presentation-request";

const TEST_RATE_LIMIT_MS = 60_000;
const testRateLimit = new Map<string, number>();

const checkbox = z.preprocess((value) => value === "on" || value === "true", z.boolean());
const optionalText = (max = 4000) => z.string().max(max).optional().or(z.literal(""));

const settingsSchema = z.object({
  provider: z.enum(["mock", "openai"]).default("mock"),
  apiKey: optionalText(300),
  model: z.string().min(2).max(120).default(DEFAULT_AI_MODEL),
  temperature: z.coerce.number().min(0).max(1).default(0.2),
  maxOutputTokens: z.coerce.number().int().min(64).max(MAX_OUTPUT_TOKEN_LIMIT).default(1200),
  timeoutMs: z.coerce.number().int().min(1000).max(MAX_TIMEOUT_MS).default(12000),
  retryCount: z.coerce.number().int().min(0).max(MAX_RETRY_COUNT).default(0),
  contentEnabled: checkbox.default(false),
  assistantEnabled: checkbox.default(false),
  ragEnabled: checkbox.default(false)
});

export async function updateAIProviderSettingsAction(formData: FormData) {
  const session = await requireAISettingsManager();
  if (await isPresentationRequest()) redirect(aiSettingsPath("error", "presentation_read_only"));
  const parsed = settingsSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) redirect(aiSettingsPath("error", "validation"));

  const current = await getAIProviderSettings();
  const next: AIProviderSettings = {
    ...current,
    provider: parsed.data.provider,
    model: parsed.data.model.trim(),
    temperature: parsed.data.temperature,
    maxOutputTokens: parsed.data.maxOutputTokens,
    timeoutMs: parsed.data.timeoutMs,
    retryCount: parsed.data.retryCount,
    contentEnabled: parsed.data.contentEnabled,
    assistantEnabled: parsed.data.assistantEnabled,
    ragEnabled: parsed.data.ragEnabled
  };
  const apiKey = parsed.data.apiKey?.trim();

  if (apiKey) {
    try {
      assertEncryptionKeyAvailable();
      const encrypted = encryptCredential(apiKey);
      next.encryptedCredential = encrypted.encryptedCredential;
      next.credentialIv = encrypted.credentialIv;
      next.credentialAuthTag = encrypted.credentialAuthTag;
      next.credentialPreview = maskCredential(apiKey);
      next.lastTestSucceeded = null;
      next.lastErrorCode = null;
      next.lastErrorMessage = null;
    } catch (error) {
      if (error instanceof CredentialEncryptionError) redirect(aiSettingsPath("error", error.code));
      redirect(aiSettingsPath("error", "encryption_failed"));
    }
  }

  const setting = await saveAIProviderSettings(next);
  await writeAuditLog({
    actorId: session.sub,
    action: apiKey ? "aiSetting.credential.update" : "aiSetting.update",
    entityType: "AISetting",
    entityId: setting.id,
    metadata: {
      key: setting.key,
      provider: next.provider,
      model: next.model,
      credentialChanged: Boolean(apiKey)
    }
  });

  revalidatePath("/admin/ai-ayarlari");
  redirect(aiSettingsPath("success", "updated"));
}

export async function removeOpenAICredentialAction(formData: FormData) {
  void formData;
  const session = await requireAISettingsManager();
  if (await isPresentationRequest()) redirect(aiSettingsPath("error", "presentation_read_only"));
  const current = await getAIProviderSettings();
  const next: AIProviderSettings = {
    ...current,
    provider: "mock",
    encryptedCredential: null,
    credentialIv: null,
    credentialAuthTag: null,
    credentialPreview: null,
    contentEnabled: false,
    assistantEnabled: false,
    ragEnabled: false,
    lastTestSucceeded: null,
    lastErrorCode: null,
    lastErrorMessage: null
  };
  const setting = await saveAIProviderSettings(next);
  await writeAuditLog({
    actorId: session.sub,
    action: "aiSetting.credential.remove",
    entityType: "AISetting",
    entityId: setting.id,
    metadata: { key: setting.key, provider: next.provider }
  });

  revalidatePath("/admin/ai-ayarlari");
  redirect(aiSettingsPath("success", "credential_removed"));
}

export async function testAIProviderConnectionAction() {
  const session = await requireAISettingsTester();
  if (await isPresentationRequest()) redirect(aiSettingsPath("success", "mock_test"));
  const rateLimitUntil = testRateLimit.get(session.sub) ?? 0;
  if (Date.now() < rateLimitUntil) redirect(aiSettingsPath("error", "rate_limited"));
  testRateLimit.set(session.sub, Date.now() + TEST_RATE_LIMIT_MS);

  const current = await getAIProviderSettings();
  if (current.provider === "mock") {
    await persistTestResult(current, {
      lastTestSucceeded: false,
      lastTestLatencyMs: 0,
      lastErrorCode: "mock_provider",
      lastErrorMessage: "Mock provider aktif; OpenAI isteği gönderilmedi."
    });
    redirect(aiSettingsPath("success", "mock_test"));
  }

  if (!hasStoredCredential(current)) {
    await persistTestResult(current, {
      lastTestSucceeded: false,
      lastTestLatencyMs: 0,
      lastErrorCode: "missing_credential",
      lastErrorMessage: "OpenAI API anahtarı kayıtlı değil."
    });
    redirect(aiSettingsPath("error", "missing_credential"));
  }

  let apiKey = "";
  try {
    apiKey = decryptCredential({
      encryptedCredential: current.encryptedCredential ?? "",
      credentialIv: current.credentialIv ?? "",
      credentialAuthTag: current.credentialAuthTag ?? ""
    });
  } catch (error) {
    const code = error instanceof CredentialEncryptionError ? error.code : "decrypt_failed";
    await persistTestResult(current, {
      lastTestSucceeded: false,
      lastTestLatencyMs: 0,
      lastErrorCode: code,
      lastErrorMessage: "Kayıtlı API anahtarı güvenli şekilde çözülemedi."
    });
    redirect(aiSettingsPath("error", code));
  }

  const result = await new OpenAIProvider({ apiKey, settings: current }).testConnection();
  await persistTestResult(current, {
    lastTestSucceeded: result.ok,
    lastTestLatencyMs: result.latencyMs,
    lastErrorCode: result.errorCode,
    lastErrorMessage: result.errorMessage
  });

  redirect(aiSettingsPath(result.ok ? "success" : "error", result.ok ? "test_ok" : "test_failed"));
}

async function persistTestResult(
  current: AIProviderSettings,
  result: Pick<AIProviderSettings, "lastTestSucceeded" | "lastTestLatencyMs" | "lastErrorCode" | "lastErrorMessage">
) {
  await saveAIProviderSettings({
    ...current,
    lastTestedAt: new Date().toISOString(),
    ...result
  });
  revalidatePath("/admin/ai-ayarlari");
}

async function requireAISettingsManager() {
  const session = await auth();
  if (!session) redirect("/giris");
  if (session.role !== "SUPER_ADMIN") redirect(aiSettingsPath("error", "forbidden"));
  return session;
}

async function requireAISettingsTester() {
  const session = await auth();
  if (!session) redirect("/giris");
  if (!["SUPER_ADMIN", "ADMIN"].includes(session.role)) redirect("/admin");
  return session;
}

function aiSettingsPath(type: "success" | "error", code: string) {
  return `/admin/ai-ayarlari?${type}=${encodeURIComponent(code)}`;
}
