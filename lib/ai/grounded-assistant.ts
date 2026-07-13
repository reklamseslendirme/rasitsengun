import "server-only";

import type { UrgencyLevel } from "@prisma/client";
import { appendLegalDisclaimer } from "@/lib/ai/disclaimer";
import { detectDeadlineRisk } from "@/lib/ai/guardrails";
import { getAIProviderSettings, hasStoredCredential } from "@/lib/ai/settings";
import { retrieveLegalKnowledge, type LegalKnowledgeRetrievalResult, type LegalKnowledgeSource } from "@/lib/ai/retrieval";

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
    effectiveProvider: "knowledge_center_grounded" | "safe_no_source_fallback";
    presentationMode: boolean;
    fallbackReason: string | null;
  };
};

type GroundedAssistantInput = {
  category: string;
  message: string;
  urgencyLevel: UrgencyLevel;
  hasDeadlineRisk: boolean;
  presentationMode: boolean;
};

export async function generateGroundedAssistantReply(input: GroundedAssistantInput): Promise<GroundedAssistantResponse> {
  const [settings, retrieval] = await Promise.all([
    getAIProviderSettings(),
    retrieveLegalKnowledge({ category: input.category, message: input.message })
  ]);

  const providerStatus = {
    requestedProvider: settings.provider,
    effectiveProvider: retrieval.status === "FOUND" ? "knowledge_center_grounded" as const : "safe_no_source_fallback" as const,
    presentationMode: input.presentationMode,
    fallbackReason: fallbackReason(settings, retrieval, input.presentationMode)
  };
  const hasDeadlineRisk = input.hasDeadlineRisk || detectDeadlineRisk(input.message);
  const ctas = buildContextualCtas(input.message, hasDeadlineRisk, input.urgencyLevel);
  const content = retrieval.status === "FOUND"
    ? buildGroundedContent(input.category, retrieval.sources, ctas, hasDeadlineRisk)
    : buildNoSourceContent(input.category, ctas, hasDeadlineRisk);

  return {
    content: appendLegalDisclaimer(content),
    summary: buildSummary(input.category, input.message, retrieval, providerStatus.fallbackReason),
    hasDeadlineRisk,
    retrieval,
    sources: retrieval.sources,
    ctas,
    providerStatus
  };
}

function fallbackReason(
  settings: Awaited<ReturnType<typeof getAIProviderSettings>>,
  retrieval: LegalKnowledgeRetrievalResult,
  presentationMode: boolean
) {
  if (presentationMode) return "presentation_mode_deterministic_reply";
  if (retrieval.status !== "FOUND") return "no_eligible_knowledge_sources";
  if (settings.provider === "openai" && settings.assistantEnabled && settings.ragEnabled && hasStoredCredential(settings)) {
    return "openai_assistant_generation_prepared_but_not_enabled_in_this_phase";
  }
  if (settings.provider === "openai" && !hasStoredCredential(settings)) return "openai_credential_missing";
  return null;
}

function buildGroundedContent(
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

function buildNoSourceContent(category: string, ctas: AssistantCallToAction[], hasDeadlineRisk: boolean) {
  const deadlineLine = hasDeadlineRisk
    ? "Mesajınızda süre veya resmi işlem riski olabilecek ifadeler var. Hak kaybı yaşamamak için belge tarihleriyle birlikte hızlı randevu talebi oluşturmanız daha güvenli olur."
    : "Genel bilgiyle kesin yönlendirme yapmak yerine olay ve belgelerin ofis tarafından ön değerlendirmeye alınması daha doğru olur.";
  const ctaLine = ctas.length ? `Bu aşamada en uygun adım: ${ctas[0].label} (${ctas[0].href}).` : "Bu aşamada ön görüşme formunu doldurabilirsiniz.";

  return [
    `${category} için Hukuk Bilgi Merkezi içinde bu soruya yeterince yakın, yayınlanmış ve indekslenmiş kaynak bulamadım.`,
    "Bu nedenle genel model bilgisinden kesin hukuki cevap üretmiyorum.",
    deadlineLine,
    ctaLine
  ].join("\n\n");
}

function buildContextualCtas(message: string, hasDeadlineRisk: boolean, urgencyLevel: UrgencyLevel): AssistantCallToAction[] {
  const text = message.toLocaleLowerCase("tr-TR");
  const ctas: AssistantCallToAction[] = [];

  if (hasDeadlineRisk || urgencyLevel === "HIGH" || urgencyLevel === "CRITICAL") {
    ctas.push({ label: "Randevu Al", href: "/randevu", reason: "Süre veya hak kaybı riski olabilir." });
  }
  if (/belge|evrak|tapu|tebligat|sözleşme|sozlesme|dilekçe|dilekce|dekont|bordro/i.test(text)) {
    ctas.push({ label: "Belge Yükle", href: "/belge-yukle", reason: "Belge incelemesi gerekebilir." });
  }
  if (/görüş|gorus|başvur|basvur|dava|itiraz|talep|avukat/i.test(text) || !ctas.length) {
    ctas.push({ label: "Ön Görüşme", href: "/on-gorusme", reason: "Olay bilgileri yapılandırılmış şekilde alınabilir." });
  }
  if (/telefon|adres|mail|e-posta|ulaş|ulas|iletişim|iletisim/i.test(text)) {
    ctas.push({ label: "İletişim", href: "/iletisim", reason: "Ofis iletişim bilgilerine ihtiyaç var." });
  }

  return uniqueCtas(ctas).slice(0, 3);
}

function uniqueCtas(ctas: AssistantCallToAction[]) {
  const seen = new Set<string>();
  return ctas.filter((cta) => {
    if (seen.has(cta.href)) return false;
    seen.add(cta.href);
    return true;
  });
}

function buildSummary(
  category: string,
  message: string,
  retrieval: LegalKnowledgeRetrievalResult,
  fallbackReason: string | null
) {
  const sourceTitles = retrieval.sources.map((source) => source.title).filter((title, index, array) => array.indexOf(title) === index);
  return [
    `Kategori: ${category}.`,
    `Kullanıcı beyanı: ${message.slice(0, 500)}.`,
    `RAG: ${retrieval.status}; kaynak sayısı: ${sourceTitles.length}.`,
    fallbackReason ? `Fallback: ${fallbackReason}.` : null
  ].filter(Boolean).join(" ");
}
