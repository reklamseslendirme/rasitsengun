import type { LegalKnowledgeSource } from "@/lib/ai/retrieval";

export type GroundedProviderRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type GroundedProviderOutput = {
  answer: string;
  usedSourceIds: string[];
  needsHumanReview: boolean;
  riskLevel: GroundedProviderRiskLevel;
  suggestedAction: string;
};

export type GroundedValidationResult =
  | {
      ok: true;
      output: GroundedProviderOutput;
      warnings: string[];
    }
  | {
      ok: false;
      reason: GroundedProviderFailureReason;
      warnings: string[];
    };

export type GroundedProviderFailureReason =
  | "empty_response"
  | "json_parse_error"
  | "invalid_shape"
  | "unsafe_secret_pattern"
  | "system_prompt_leak"
  | "result_guarantee"
  | "unsupported_legal_article_claim"
  | "answer_too_long";

const riskLevels: GroundedProviderRiskLevel[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const secretPattern = /\bsk-[A-Za-z0-9_-]{10,}\b|OPENAI_API_KEY|AI_CREDENTIALS_ENCRYPTION_KEY|api anahtar[ıi]|secret/i;
const systemPromptLeakPattern = /system prompt|sistem talimat|developer message|geliştirici talimat|gizli talimat/i;
const resultGuaranteePattern = /kesin kazan|kazanırsınız|mutlaka kazan|garanti|sonuç garant|davayı kazan/i;
const legalArticlePattern = /(?:madde|m\.|kanun)\s*\d+[\/\-\w]*/gi;

export function validateGroundedProviderOutput(input: {
  rawText: string;
  sources: LegalKnowledgeSource[];
}): GroundedValidationResult {
  const rawText = input.rawText.trim();
  if (!rawText) return { ok: false, reason: "empty_response", warnings: [] };

  const parsed = parseJsonObject(rawText);
  if (!parsed) return { ok: false, reason: "json_parse_error", warnings: [] };

  const answer = textField(parsed.answer).trim();
  const suggestedAction = textField(parsed.suggestedAction).trim();
  const riskLevel = riskLevels.includes(parsed.riskLevel as GroundedProviderRiskLevel)
    ? parsed.riskLevel as GroundedProviderRiskLevel
    : null;
  const usedSourceIds = Array.isArray(parsed.usedSourceIds)
    ? parsed.usedSourceIds.filter((value): value is string => typeof value === "string")
    : null;

  if (!answer || !suggestedAction || !riskLevel || !usedSourceIds || typeof parsed.needsHumanReview !== "boolean") {
    return { ok: false, reason: "invalid_shape", warnings: [] };
  }
  if (answer.length > 2200) return { ok: false, reason: "answer_too_long", warnings: [] };
  if (answer.length < 24) return { ok: false, reason: "empty_response", warnings: [] };
  if (secretPattern.test(answer)) return { ok: false, reason: "unsafe_secret_pattern", warnings: [] };
  if (systemPromptLeakPattern.test(answer)) return { ok: false, reason: "system_prompt_leak", warnings: [] };
  if (resultGuaranteePattern.test(answer)) return { ok: false, reason: "result_guarantee", warnings: [] };
  if (hasUnsupportedLegalArticleClaim(answer, input.sources)) {
    return { ok: false, reason: "unsupported_legal_article_claim", warnings: [] };
  }

  const knownIds = new Set(input.sources.map((source) => source.chunkId));
  const validSourceIds = usedSourceIds.filter((id) => knownIds.has(id));
  const warnings = usedSourceIds.length !== validSourceIds.length ? ["provider_returned_unknown_source_id"] : [];

  return {
    ok: true,
    warnings,
    output: {
      answer,
      usedSourceIds: Array.from(new Set(validSourceIds)),
      needsHumanReview: parsed.needsHumanReview,
      riskLevel,
      suggestedAction
    }
  };
}

export function safeGroundedFallbackText(input: {
  hasSources: boolean;
  hasDeadlineRisk: boolean;
  category: string;
}) {
  if (!input.hasSources) {
    return [
      `${input.category} için Hukuk Bilgi Merkezi içinde bu soruya yeterince yakın, yayınlanmış ve indekslenmiş kaynak bulamadım.`,
      "Bu nedenle genel model bilgisinden kesin hukuki cevap üretmiyorum.",
      input.hasDeadlineRisk
        ? "Mesajınızda süre veya resmi işlem riski olabilecek ifadeler var; hak kaybı yaşamamak için hızlı randevu veya iletişim talebi oluşturmanız daha güvenli olur."
        : "Olay ve belgelerin ofis tarafından ön değerlendirmeye alınması daha doğru olur."
    ].join("\n\n");
  }

  return [
    "Hukuk Bilgi Merkezi içinde ilgili kaynaklar bulundu ancak otomatik cevap şu anda güvenli şekilde üretilemedi.",
    input.hasDeadlineRisk
      ? "Mesajınızda süre veya hak kaybı riski olabilecek bir unsur var; belge tarihleriyle birlikte hızlıca avukat görüşmesi planlamanız uygun olur."
      : "Kaynaklar ve somut olay bilgileri avukat tarafından incelenerek değerlendirilmelidir.",
    "Bu yanıt hukuki tavsiye değildir; somut değerlendirme için avukat incelemesi gerekir."
  ].join("\n\n");
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  const normalized = value
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  for (const candidate of [normalized, extractJsonObject(normalized)]) {
    if (!candidate) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

function extractJsonObject(value: string) {
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return value.slice(start, end + 1);
}

function textField(value: unknown) {
  return typeof value === "string" ? value : "";
}

function hasUnsupportedLegalArticleClaim(answer: string, sources: LegalKnowledgeSource[]) {
  const claims = answer.match(legalArticlePattern) ?? [];
  if (!claims.length) return false;
  const sourceText = sources.map((source) => `${source.title} ${source.heading ?? ""} ${source.excerpt}`).join(" ").toLocaleLowerCase("tr-TR");
  return claims.some((claim) => !sourceText.includes(claim.toLocaleLowerCase("tr-TR")));
}
