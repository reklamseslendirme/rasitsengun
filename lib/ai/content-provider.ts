import "server-only";

import type { ContentDraftTargetType } from "@prisma/client";
import { siteConfig } from "@/config/site";
import { absoluteUrl } from "@/lib/utils";
import { analyzeContentDraft } from "@/lib/ai/content-guardrails";
import { buildContentPrompt, targetTypeLabel } from "@/lib/ai/content-prompts";

export type GenerateDraftInput = {
  targetType: ContentDraftTargetType;
  cityName?: string | null;
  citySlug?: string | null;
  serviceTitle?: string | null;
  serviceSlug?: string | null;
  prompt?: string | null;
};

export type GeneratedContentDraft = {
  prompt: string;
  generatedTitle: string;
  generatedMetaDescription: string;
  generatedSummary: string;
  generatedContent: string;
  generatedFaq: Array<{ question: string; answer: string }>;
  generatedSchemaPreview: Record<string, unknown>;
  generatedInternalLinks: Array<{ title: string; href: string; description?: string }>;
  seoRiskNotes: string[];
  legalRiskNotes: string[];
};

export interface ContentAIProvider {
  generateServiceDraft(input: GenerateDraftInput): Promise<GeneratedContentDraft>;
  generateCityServiceLandingDraft(input: GenerateDraftInput): Promise<GeneratedContentDraft>;
  generateArticleDraft(input: GenerateDraftInput): Promise<GeneratedContentDraft>;
  generateFaqDraft(input: GenerateDraftInput): Promise<GeneratedContentDraft>;
  generateGlossaryDraft(input: GenerateDraftInput): Promise<GeneratedContentDraft>;
  generateCalculatorDraft(input: GenerateDraftInput): Promise<GeneratedContentDraft>;
}

export class MockContentAIProvider implements ContentAIProvider {
  async generateServiceDraft(input: GenerateDraftInput) {
    return buildMockDraft(input);
  }

  async generateCityServiceLandingDraft(input: GenerateDraftInput) {
    return buildMockDraft(input);
  }

  async generateArticleDraft(input: GenerateDraftInput) {
    return buildMockDraft(input);
  }

  async generateFaqDraft(input: GenerateDraftInput) {
    return buildMockDraft(input);
  }

  async generateGlossaryDraft(input: GenerateDraftInput) {
    return buildMockDraft(input);
  }

  async generateCalculatorDraft(input: GenerateDraftInput) {
    return buildMockDraft(input);
  }
}

export class OpenAIContentProvider extends MockContentAIProvider {
  // Placeholder: gerçek OpenAI bağlantısı eklenene kadar güvenli mock üretim yapılır.
}

export function getContentAIProvider(): ContentAIProvider {
  return process.env.OPENAI_API_KEY ? new OpenAIContentProvider() : new MockContentAIProvider();
}

export async function generateContentDraft(input: GenerateDraftInput) {
  const provider = getContentAIProvider();
  switch (input.targetType) {
    case "SERVICE":
      return provider.generateServiceDraft(input);
    case "CITY_SERVICE_LANDING":
      return provider.generateCityServiceLandingDraft(input);
    case "ARTICLE":
      return provider.generateArticleDraft(input);
    case "FAQ":
      return provider.generateFaqDraft(input);
    case "GLOSSARY":
      return provider.generateGlossaryDraft(input);
    case "CALCULATOR":
      return provider.generateCalculatorDraft(input);
  }
}

function buildMockDraft(input: GenerateDraftInput): GeneratedContentDraft {
  const cityName = input.cityName ?? "Türkiye";
  const citySlug = input.citySlug ?? "turkiye";
  const serviceTitle = input.serviceTitle ?? "hukuki süreç";
  const serviceSlug = input.serviceSlug ?? "hukuki-surec";
  const prompt = buildContentPrompt({
    targetType: input.targetType,
    cityName,
    serviceTitle,
    customPrompt: input.prompt
  });
  const title = input.targetType === "CITY_SERVICE_LANDING"
    ? `${cityName} ${serviceTitle}`
    : `${serviceTitle} Hakkında Bilgilendirme`;
  const canonicalPath = input.targetType === "CITY_SERVICE_LANDING"
    ? `/${citySlug}/${serviceSlug}`
    : `/hizmet-alanlari/${serviceSlug}`;
  const summary =
    `${cityName} için ${serviceTitle.toLocaleLowerCase("tr-TR")} konusunda ilk değerlendirme; olay tarihi, belge durumu, taraflar ve süre riski birlikte ele alınarak yapılmalıdır. Bu metin genel bilgilendirme niteliğindedir, hukuki tavsiye yerine geçmez ve somut dosya için avukat incelemesi gerekir.`;
  const faq = [
    {
      question: `${cityName} için ${serviceTitle.toLocaleLowerCase("tr-TR")} sürecinde hangi belgeler önemlidir?`,
      answer: "Resmi kayıtlar, tebligatlar, sözleşmeler, ödeme belgeleri ve olay kronolojisi ön değerlendirme için birlikte incelenmelidir."
    },
    {
      question: `${serviceTitle} konusunda süre riski nasıl değerlendirilir?`,
      answer: "Süre riski, tebliğ tarihi, olay tarihi, başvuru yolu ve kanuni hak düşürücü süreler dikkate alınarak dosya özelinde kontrol edilmelidir."
    }
  ];
  const content = [
    `## Kısa Cevap\n${summary}`,
    `## Süreç\n${cityName} bağlamında ${serviceTitle.toLocaleLowerCase("tr-TR")} süreci, olayın türüne ve mevcut belgelere göre değişebilir. Ön değerlendirme yapılırken tarih sıralaması, tarafların konumu ve resmi kayıtların uyumu kontrol edilmelidir.`,
    "## Gerekli Belgeler\nTapu, nüfus, tebligat, sözleşme, ödeme dekontu, tutanak veya mahkeme/kurum evrakı gibi belgeler konuya göre ayrıştırılmalıdır.",
    "## Süre ve Risk\nBaşvuru veya dava süreleri somut olaya göre değişir. Bu nedenle ziyaretçiye kesin sonuç vaadi verilmeden, tarihlerin avukat tarafından kontrol edilmesi gerektiği belirtilmelidir.",
    "## Ön Görüşme Yönlendirmesi\nZiyaretçi, belgelerini ve olay kronolojisini hazırladıktan sonra ön görüşme formuna yönlendirilmelidir."
  ].join("\n\n");
  const generatedInternalLinks = [
    { title: "Ön görüşme talebi", href: "/on-gorusme", description: "Belgeler ve olay özetiyle güvenli başlangıç." },
    { title: serviceTitle, href: `/hizmet-alanlari/${serviceSlug}`, description: "Ana hizmet bilgilendirme sayfası." },
    { title: "AI asistan", href: "/ai-asistan", description: "Hukuki tavsiye vermeyen ön hazırlık asistanı." }
  ];
  const generatedSchemaPreview = {
    seoTitle: title,
    metaDescription: `${cityName} ${serviceTitle} süreci, belgeler, süre riski ve ön görüşme hazırlığı hakkında genel bilgilendirme.`,
    canonical: absoluteUrl(canonicalPath),
    faqSchema: {
      "@type": "FAQPage",
      mainEntity: faq.map((item) => ({ "@type": "Question", name: item.question }))
    },
    legalServiceSchema: {
      "@type": "LegalService",
      name: `${cityName} ${serviceTitle}`,
      provider: siteConfig.shortName,
      url: absoluteUrl(canonicalPath)
    },
    breadcrumbSchema: {
      "@type": "BreadcrumbList",
      itemListElement: ["Ana Sayfa", targetTypeLabel(input.targetType), title]
    },
    webPageSchema: {
      "@type": "WebPage",
      name: title,
      url: absoluteUrl(canonicalPath)
    }
  };
  const risks = analyzeContentDraft({ title, summary, content, faq });

  return {
    prompt,
    generatedTitle: title,
    generatedMetaDescription: generatedSchemaPreview.metaDescription,
    generatedSummary: summary,
    generatedContent: content,
    generatedFaq: faq,
    generatedSchemaPreview,
    generatedInternalLinks,
    ...risks
  };
}
