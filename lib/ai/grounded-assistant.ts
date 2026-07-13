import "server-only";

import type { UrgencyLevel } from "@prisma/client";
import { appendLegalDisclaimer } from "@/lib/ai/disclaimer";
import { detectDeadlineRisk } from "@/lib/ai/guardrails";
import { CredentialEncryptionError, decryptCredential } from "@/lib/ai/credentials";
import { OpenAIProvider, openAIErrorCategory, type OpenAIGroundedGenerationResult, type OpenAIProviderErrorCategory } from "@/lib/ai/openai-provider";
import {
  defaultAIProviderSettings,
  getAIProviderSettings,
  hasStoredCredential,
  type AIProviderSettings
} from "@/lib/ai/settings";
import type { LegalKnowledgeRetrievalResult, LegalKnowledgeSource } from "@/lib/ai/retrieval";
import { retrieveLegalKnowledgeWithSemanticShadow } from "@/lib/ai/semantic-shadow";
import { safeGroundedFallbackText, validateGroundedProviderOutput, type GroundedProviderFailureReason, type GroundedProviderRiskLevel } from "@/lib/ai/grounded-safety";

export type AssistantCallToAction = {
  label: string;
  href: string;
  reason: string;
};

export type GroundedAssistantResponse = {
  content: string;
  summary: string;
  hasDeadlineRisk: boolean;
  retrieval: LegalKnowledgeRetrievalResult;
  sources: LegalKnowledgeSource[];
  ctas: AssistantCallToAction[];
  providerStatus: {
    requestedProvider: string;
    effectiveProvider: "openai" | "knowledge_center_deterministic" | "safe_no_source_fallback" | "safe_provider_fallback";
    generationMode: "provider" | "presentation" | "fallback";
    providerConfigured: boolean;
    providerUsed: "openai" | "none";
    model: string | null;
    presentationMode: boolean;
    fallbackReason: GroundedFallbackReason | null;
    providerErrorCategory: OpenAIProviderErrorCategory | GroundedProviderFailureReason | "decrypt_failed" | null;
    durationMs: number;
    needsHumanReview: boolean;
    riskLevel: GroundedProviderRiskLevel;
    usedSourceIds: string[];
    validationWarnings: string[];
  };
};

type GroundedAssistantInput = {
  category: string;
  message: string;
  urgencyLevel: UrgencyLevel;
  hasDeadlineRisk: boolean;
  presentationMode: boolean;
};

type GroundedAssistantDependencies = {
  getSettings?: () => Promise<AIProviderSettings>;
  retrieve?: (input: { category: string; message: string; presentationMode: boolean }) => Promise<LegalKnowledgeRetrievalResult>;
  generateWithProvider?: (input: {
    settings: AIProviderSettings;
    category: string;
    message: string;
    sources: LegalKnowledgeSource[];
    hasDeadlineRisk: boolean;
  }) => Promise<OpenAIGroundedGenerationResult>;
};

type GroundedFallbackReason =
  | "no_eligible_knowledge_sources"
  | "presentation_mode_deterministic_reply"
  | "provider_not_openai"
  | "assistant_generation_disabled"
  | "rag_disabled"
  | "missing_credential"
  | "decrypt_failed"
  | "provider_error"
  | "invalid_provider_response";

export async function generateGroundedAssistantReply(
  input: GroundedAssistantInput,
  dependencies: GroundedAssistantDependencies = {}
): Promise<GroundedAssistantResponse> {
  const startedAt = Date.now();
  const [settings, retrieval] = await Promise.all([
    (dependencies.getSettings ?? getAIProviderSettings)(),
    (dependencies.retrieve ?? retrieveGroundedLegalKnowledge)({
      category: input.category,
      message: input.message,
      presentationMode: input.presentationMode
    })
  ]);
  const hasDeadlineRisk = input.hasDeadlineRisk || detectDeadlineRisk(input.message);
  const ctas = buildContextualCtas(input.message, hasDeadlineRisk, input.urgencyLevel);

  if (retrieval.status !== "FOUND") {
    return fallbackResponse({
      input,
      retrieval,
      sources: [],
      ctas,
      hasDeadlineRisk,
      settings,
      startedAt,
      effectiveProvider: "safe_no_source_fallback",
      generationMode: "fallback",
      fallbackReason: "no_eligible_knowledge_sources",
      providerErrorCategory: null
    });
  }

  if (input.presentationMode) {
    const content = buildDeterministicGroundedContent(input.category, retrieval.sources, ctas, hasDeadlineRisk);
    return {
      content: appendLegalDisclaimer(content),
      summary: buildSummary(input.category, input.message, retrieval, "presentation_mode_deterministic_reply", "presentation"),
      hasDeadlineRisk,
      retrieval,
      sources: retrieval.sources,
      ctas,
      providerStatus: {
        requestedProvider: settings.provider,
        effectiveProvider: "knowledge_center_deterministic",
        generationMode: "presentation",
        providerConfigured: providerReady(settings).ready,
        providerUsed: "none",
        model: settings.model,
        presentationMode: true,
        fallbackReason: "presentation_mode_deterministic_reply",
        providerErrorCategory: null,
        durationMs: Date.now() - startedAt,
        needsHumanReview: hasDeadlineRisk,
        riskLevel: riskLevelFromInput(input.urgencyLevel, hasDeadlineRisk),
        usedSourceIds: retrieval.sources.map((source) => source.chunkId),
        validationWarnings: []
      }
    };
  }

  const readiness = providerReady(settings);
  if (!readiness.ready) {
    return fallbackResponse({
      input,
      retrieval,
      sources: retrieval.sources,
      ctas,
      hasDeadlineRisk,
      settings,
      startedAt,
      effectiveProvider: "safe_provider_fallback",
      generationMode: "fallback",
      fallbackReason: readiness.reason,
      providerErrorCategory: null
    });
  }

  let providerResult: OpenAIGroundedGenerationResult;
  try {
    providerResult = await (dependencies.generateWithProvider ?? generateWithOpenAIProvider)({
      settings,
      category: input.category,
      message: input.message,
      sources: retrieval.sources,
      hasDeadlineRisk
    });
  } catch (error) {
    const category = error instanceof CredentialEncryptionError ? "decrypt_failed" : openAIErrorCategory(error);
    return fallbackResponse({
      input,
      retrieval,
      sources: retrieval.sources,
      ctas,
      hasDeadlineRisk,
      settings,
      startedAt,
      effectiveProvider: "safe_provider_fallback",
      generationMode: "fallback",
      fallbackReason: category === "decrypt_failed" ? "decrypt_failed" : "provider_error",
      providerErrorCategory: category
    });
  }

  const validation = validateGroundedProviderOutput({
    rawText: providerResult.rawText,
    sources: retrieval.sources
  });

  if (!validation.ok) {
    return fallbackResponse({
      input,
      retrieval,
      sources: retrieval.sources,
      ctas,
      hasDeadlineRisk,
      settings,
      startedAt,
      effectiveProvider: "safe_provider_fallback",
      generationMode: "fallback",
      fallbackReason: "invalid_provider_response",
      providerErrorCategory: validation.reason,
      validationWarnings: validation.warnings,
      model: providerResult.model,
      durationMs: providerResult.durationMs
    });
  }

  const usedSources = selectUsedSources(retrieval.sources, validation.output.usedSourceIds);

  return {
    content: appendLegalDisclaimer(validation.output.answer),
    summary: buildSummary(input.category, input.message, retrieval, null, "provider"),
    hasDeadlineRisk,
    retrieval,
    sources: usedSources.length ? usedSources : retrieval.sources,
    ctas,
    providerStatus: {
      requestedProvider: settings.provider,
      effectiveProvider: "openai",
      generationMode: "provider",
      providerConfigured: true,
      providerUsed: "openai",
      model: providerResult.model,
      presentationMode: false,
      fallbackReason: null,
      providerErrorCategory: null,
      durationMs: providerResult.durationMs,
      needsHumanReview: validation.output.needsHumanReview,
      riskLevel: validation.output.riskLevel,
      usedSourceIds: validation.output.usedSourceIds,
      validationWarnings: validation.warnings
    }
  };
}

async function generateWithOpenAIProvider(input: {
  settings: AIProviderSettings;
  category: string;
  message: string;
  sources: LegalKnowledgeSource[];
  hasDeadlineRisk: boolean;
}) {
  const apiKey = decryptCredential({
    encryptedCredential: input.settings.encryptedCredential ?? "",
    credentialIv: input.settings.credentialIv ?? "",
    credentialAuthTag: input.settings.credentialAuthTag ?? ""
  });

  return new OpenAIProvider({ apiKey, settings: input.settings }).generateGroundedAssistantReply({
    category: input.category,
    message: input.message,
    sources: input.sources,
    hasDeadlineRisk: input.hasDeadlineRisk
  });
}

function fallbackResponse(input: {
  input: GroundedAssistantInput;
  retrieval: LegalKnowledgeRetrievalResult;
  sources: LegalKnowledgeSource[];
  ctas: AssistantCallToAction[];
  hasDeadlineRisk: boolean;
  settings: AIProviderSettings;
  startedAt: number;
  effectiveProvider: GroundedAssistantResponse["providerStatus"]["effectiveProvider"];
  generationMode: GroundedAssistantResponse["providerStatus"]["generationMode"];
  fallbackReason: GroundedFallbackReason;
  providerErrorCategory: GroundedAssistantResponse["providerStatus"]["providerErrorCategory"];
  validationWarnings?: string[];
  model?: string | null;
  durationMs?: number;
}): GroundedAssistantResponse {
  const hasSources = input.sources.length > 0;
  return {
    content: appendLegalDisclaimer(safeGroundedFallbackText({
      hasSources,
      hasDeadlineRisk: input.hasDeadlineRisk,
      category: input.input.category
    })),
    summary: buildSummary(input.input.category, input.input.message, input.retrieval, input.fallbackReason, "fallback"),
    hasDeadlineRisk: input.hasDeadlineRisk,
    retrieval: input.retrieval,
    sources: input.sources,
    ctas: input.ctas,
    providerStatus: {
      requestedProvider: input.settings.provider,
      effectiveProvider: input.effectiveProvider,
      generationMode: input.generationMode,
      providerConfigured: providerReady(input.settings).ready,
      providerUsed: "none",
      model: input.model ?? input.settings.model,
      presentationMode: input.input.presentationMode,
      fallbackReason: input.fallbackReason,
      providerErrorCategory: input.providerErrorCategory,
      durationMs: input.durationMs ?? Date.now() - input.startedAt,
      needsHumanReview: true,
      riskLevel: riskLevelFromInput(input.input.urgencyLevel, input.hasDeadlineRisk),
      usedSourceIds: [],
      validationWarnings: input.validationWarnings ?? []
    }
  };
}

function providerReady(settings: AIProviderSettings): { ready: true; reason: null } | { ready: false; reason: GroundedFallbackReason } {
  if (settings.provider !== "openai") return { ready: false, reason: "provider_not_openai" };
  if (!settings.assistantEnabled) return { ready: false, reason: "assistant_generation_disabled" };
  if (!settings.ragEnabled) return { ready: false, reason: "rag_disabled" };
  if (!settings.model.trim()) return { ready: false, reason: "provider_error" };
  if (!hasStoredCredential(settings)) return { ready: false, reason: "missing_credential" };
  return { ready: true, reason: null };
}

function buildDeterministicGroundedContent(
  category: string,
  sources: LegalKnowledgeSource[],
  ctas: AssistantCallToAction[],
  hasDeadlineRisk: boolean
) {
  const primary = sources[0];
  const supporting = sources.slice(1, 3).map((source) => source.title).filter((title, index, array) => array.indexOf(title) === index);
  const sourceLine = supporting.length
    ? `${primary.title} ve ${supporting.join(", ")} kaynaklarındaki bilgilere göre`
    : `${primary.title} kaynağındaki bilgilere göre`;
  const headingLine = primary.heading ? `Özellikle "${primary.heading}" başlığı bu soruyla ilişkili görünüyor.` : "İlgili kaynak bu konuda ön değerlendirme çerçevesi sunuyor.";
  const deadlineLine = hasDeadlineRisk
    ? "Mesajınızda süre, tebligat, icra, duruşma veya hak kaybı ihtimali olabilecek bir unsur var; bu nedenle belge ve tarihlerin avukat tarafından hızlıca incelenmesi uygun olur."
    : "Somut olayın belgeleri ve tarihleri görülmeden kesin sonuç veya strateji değerlendirmesi yapılmamalıdır.";
  const ctaLine = ctas.length ? `Uygun sonraki adım: ${ctas[0].label} (${ctas[0].href}).` : "Uygun sonraki adım için ofisle iletişime geçebilirsiniz.";

  return [
    `${sourceLine}, ${category} başlığında önce olay tarihi, belge durumu ve karşı taraf bilgisi netleştirilmelidir.`,
    headingLine,
    deadlineLine,
    ctaLine,
    "Bu yanıt bilgi merkezi kaynaklarına dayalı kısa bir ön hazırlık notudur; somut hukuki görüş için avukat incelemesi gerekir."
  ].join("\n\n");
}

function buildContextualCtas(message: string, hasDeadlineRisk: boolean, urgencyLevel: UrgencyLevel): AssistantCallToAction[] {
  const text = message.toLocaleLowerCase("tr-TR");
  const ctas: AssistantCallToAction[] = [];
  const hasDocumentSignal = /belge|evrak|tapu|tebligat|sözleşme|sozlesme|dilekçe|dilekce|dekont|bordro/i.test(text);

  if (hasDeadlineRisk || urgencyLevel === "HIGH" || urgencyLevel === "CRITICAL") {
    ctas.push({ label: "İletişim", href: "/iletisim", reason: "Süre veya hak kaybı riski olabilir." });
    ctas.push(hasDocumentSignal
      ? { label: "Belge Yükle", href: "/belge-yukle", reason: "Belge incelemesi gerekebilir." }
      : { label: "Randevu Al", href: "/randevu", reason: "Süre veya hak kaybı riski olabilir." });
  }
  if (hasDocumentSignal) {
    ctas.push({ label: "Belge Yükle", href: "/belge-yukle", reason: "Belge incelemesi gerekebilir." });
  }
  if (/görüş|gorus|başvur|basvur|dava|itiraz|talep|avukat/i.test(text) || !ctas.length) {
    ctas.push({ label: "Ön Görüşme", href: "/on-gorusme", reason: "Olay bilgileri yapılandırılmış şekilde alınabilir." });
  }
  if (/telefon|adres|mail|e-posta|ulaş|ulas|iletişim|iletisim/i.test(text)) {
    ctas.push({ label: "İletişim", href: "/iletisim", reason: "Ofis iletişim bilgilerine ihtiyaç var." });
  }

  return uniqueCtas(ctas).slice(0, 2);
}

function uniqueCtas(ctas: AssistantCallToAction[]) {
  const seen = new Set<string>();
  return ctas.filter((cta) => {
    if (seen.has(cta.href)) return false;
    seen.add(cta.href);
    return true;
  });
}

function selectUsedSources(sources: LegalKnowledgeSource[], usedSourceIds: string[]) {
  const ids = new Set(usedSourceIds);
  return sources.filter((source) => ids.has(source.chunkId));
}

function riskLevelFromInput(urgencyLevel: UrgencyLevel, hasDeadlineRisk: boolean): GroundedProviderRiskLevel {
  if (urgencyLevel === "CRITICAL") return "CRITICAL";
  if (hasDeadlineRisk || urgencyLevel === "HIGH") return "HIGH";
  if (urgencyLevel === "MEDIUM") return "MEDIUM";
  return "LOW";
}

function buildSummary(
  category: string,
  message: string,
  retrieval: LegalKnowledgeRetrievalResult,
  fallbackReason: GroundedFallbackReason | null,
  generationMode: GroundedAssistantResponse["providerStatus"]["generationMode"]
) {
  const sourceTitles = retrieval.sources.map((source) => source.title).filter((title, index, array) => array.indexOf(title) === index);
  return [
    `Kategori: ${category}.`,
    `Kullanıcı beyanı: ${message.slice(0, 500)}.`,
    `RAG: ${retrieval.status}; kaynak sayısı: ${sourceTitles.length}.`,
    `Generation: ${generationMode}.`,
    fallbackReason ? `Fallback: ${fallbackReason}.` : null
  ].filter(Boolean).join(" ");
}

export function testAIProviderSettings(overrides: Partial<AIProviderSettings> = {}): AIProviderSettings {
  return {
    ...defaultAIProviderSettings(),
    ...overrides
  };
}

async function retrieveGroundedLegalKnowledge(input: { category: string; message: string; presentationMode: boolean }) {
  return retrieveLegalKnowledgeWithSemanticShadow(input);
}
