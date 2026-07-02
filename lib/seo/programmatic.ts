import "server-only";

import type { CanonicalMode, City, CityServiceLanding, IndexMode, Prisma, ServiceArea, ServiceSeoProfile } from "@prisma/client";
import { calculators } from "@/config/content";
import { getTargetCity } from "@/config/cities";
import { programmaticServiceAliases, serviceCanonicalSlugs } from "@/config/programmatic-seo";
import { slugify } from "@/config/slugify";
import type { ServiceAreaSeed } from "@/config/service-areas";
import { serviceAreas as fallbackServiceAreas } from "@/config/service-areas";
import { db } from "@/lib/db/prisma";
import { absoluteUrl } from "@/lib/utils";
import { getPublicArticles } from "@/lib/content/public-content";

export { programmaticServiceAliases };

export type ProgrammaticLanding = {
  city: Pick<City, "id" | "name" | "slug" | "region" | "localContext" | "seoTitleTemplate" | "introTemplate">;
  service: ServiceAreaSeed & { id?: string };
  seoProfile: ServiceSeoProfile | null;
  landing: CityServiceLanding | null;
  requestSlug: string;
  canonicalPath: string;
  canonicalUrl: string;
  canonicalMode: CanonicalMode | "SELF" | "PARENT_SERVICE" | "CUSTOM";
  shouldIndex: boolean;
  indexMode: IndexMode | "INDEX" | "NOINDEX";
  noIndexReason?: string;
  title: string;
  description: string;
  intentTitle: string;
  primaryQuestion: string;
  aiAnswerBlock: string;
  intro: string;
  cityContext: string;
  processNotes: string;
  documentNotes: string;
  deadlinesNote: string;
  costsNote: string;
  localExamples: string[];
  faq: Array<{ question: string; answer: string }>;
  contentScore: number;
  uniquenessScore: number;
  contentScoreLabel: string;
  uniquenessLabel: string;
  contentBlocks: Array<{ type: string; title: string; content: string; order: number }>;
  internalLinks: Array<{ title: string; href: string; description?: string }>;
  relatedArticles: Array<{ title: string; slug: string; excerpt: string }>;
  relatedCalculators: Array<{ title: string; slug: string; description: string }>;
};

export type ProgrammaticSitemapStats = {
  indexableCount: number;
  noindexCount: number;
  thinExcludedCount: number;
  parentCanonicalCount: number;
  totalCandidateCount: number;
};

export async function getProgrammaticLandingPage(citySlug: string, serviceSlug: string): Promise<ProgrammaticLanding | null> {
  const normalizedCitySlug = slugify(citySlug);
  const normalizedRequestSlug = slugify(serviceSlug);
  const canonicalServiceSlug = programmaticServiceAliases[normalizedRequestSlug] ?? normalizedRequestSlug;

  const [dbCity, dbService] = await Promise.all([
    safeRead(() => db.city.findFirst({ where: { slug: normalizedCitySlug, isActive: true } })),
    safeRead(() =>
      db.serviceArea.findFirst({
        where: { slug: canonicalServiceSlug, isPublished: true },
        include: { seoProfile: true }
      })
    )
  ]);

  const fallbackCity = getTargetCity(normalizedCitySlug);
  const fallbackService = fallbackServiceAreas.find((item) => item.slug === canonicalServiceSlug) ?? null;
  const city = dbCity ?? (fallbackCity ? fallbackCityToCity(fallbackCity) : null);
  const serviceRecord = dbService ?? (fallbackService ? fallbackServiceToRecord(fallbackService) : null);
  if (!city || !serviceRecord) return null;

  const landing = dbCity && dbService
    ? await safeRead(() =>
        db.cityServiceLanding.findFirst({
          where: {
            cityId: dbCity.id,
            serviceAreaId: dbService.id
          }
        })
      )
    : null;
  const blocks = dbCity && dbService
    ? await safeRead(() =>
        db.seoContentBlock.findMany({
          where: {
            isActive: true,
            OR: [
              { serviceAreaId: dbService.id },
              { cityId: dbCity.id },
              landing ? { landingId: landing.id } : { landingId: "__none__" }
            ]
          },
          orderBy: [{ order: "asc" }, { updatedAt: "desc" }]
        })
      )
    : [];

  const service = mapServiceArea(serviceRecord);
  const seoProfile: ServiceSeoProfile | null = dbService?.seoProfile ?? null;
  const canonicalRouteSlug = landing?.slug || canonicalRouteSlugForService(service.slug);
  const canonicalPath = `/${city.slug}/${canonicalRouteSlug}`;
  const aliasCanonical = normalizedRequestSlug !== canonicalRouteSlug;
  const intentTitle = landingTopic(service.title, normalizedRequestSlug, canonicalRouteSlug);
  const localFaq = asFaqArray(landing?.localFaq);
  const faq = [...localFaq, ...service.faq].slice(0, 6);
  const localExamples = asStringArray(landing?.localExamples);
  const aiAnswerBlock = landing?.aiAnswerBlock || seoProfile?.aiSummary || buildAiAnswer(city.name, intentTitle);
  const intro = landing?.customIntro || template(city.introTemplate, city.name, intentTitle) || `${city.name} için ${intentTitle} konusunda olay tarihi, belge durumu ve süre riski birlikte değerlendirilmelidir.`;
  const cityContext = city.localContext || `${city.name} ve çevresindeki hukuki süreçlerde belge hazırlığı ve süre takibi önemlidir.`;
  const contentBlocks = (blocks ?? []).map((block) => ({
    type: block.type,
    title: block.title,
    content: block.content,
    order: block.order
  }));
  const scoreInput = {
    mainText: [intro, cityContext, service.longDescription, landing?.localProcessNotes, landing?.localDocumentNotes, aiAnswerBlock, ...contentBlocks.map((block) => block.content)].filter(Boolean).join(" "),
    faqCount: faq.length,
    documentCount: service.requiredDocuments.length,
    processCount: service.processSteps.length,
    hasLocalContext: Boolean(city.localContext),
    hasExamples: localExamples.length > 0,
    hasAiAnswer: Boolean(aiAnswerBlock),
    blockCount: contentBlocks.length
  };
  const contentScore = landing?.contentScore && landing.contentScore > 0 ? landing.contentScore : calculateContentScore(scoreInput);
  const uniquenessScore = landing?.uniquenessScore && landing.uniquenessScore > 0
    ? landing.uniquenessScore
    : calculateUniquenessScore({
        cityName: city.name,
        title: landing?.customTitle,
        description: landing?.customDescription,
        customIntro: landing?.customIntro,
        localContext: city.localContext,
        localFaqCount: localFaq.length,
        localExamplesCount: localExamples.length
      });
  const forcedNoIndex = landing?.indexMode === "NOINDEX" || seoProfile?.indexMode === "NOINDEX" || landing?.isActive === false;
  const thinNoIndex = contentScore < 40;
  const weakCanonical = contentScore < 70 || uniquenessScore < 60;
  const canonicalMode = landing?.canonicalUrl
    ? "CUSTOM"
    : aliasCanonical
      ? "SELF"
      : weakCanonical
        ? "PARENT_SERVICE"
        : seoProfile?.canonicalMode ?? "SELF";
  const canonicalUrl = landing?.canonicalUrl
    ? absoluteUrl(landing.canonicalUrl)
    : canonicalMode === "PARENT_SERVICE"
      ? absoluteUrl(`/hizmet-alanlari/${service.slug}`)
      : absoluteUrl(canonicalPath);
  const shouldIndex = Boolean(!forcedNoIndex && !thinNoIndex && contentScore >= 70 && uniquenessScore >= 60);
  const indexMode = shouldIndex ? "INDEX" : "NOINDEX";
  const noIndexReason = forcedNoIndex
    ? "Kayıt noindex veya pasif"
    : thinNoIndex
      ? "Thin content koruması"
      : !shouldIndex
        ? "İçerik derinliği veya özgünlük düşük"
        : undefined;
  const title = landing?.customTitle || template(city.seoTitleTemplate, city.name, intentTitle) || `${city.name} ${intentTitle}`;
  const description = landing?.customDescription || buildDescription(city.name, intentTitle, seoProfile?.searchIntent);
  const [relatedArticles] = await Promise.all([getPublicArticles(6)]);

  return {
    city,
    service,
    seoProfile,
    landing,
    requestSlug: normalizedRequestSlug,
    canonicalPath,
    canonicalUrl,
    canonicalMode,
    shouldIndex,
    indexMode,
    noIndexReason,
    title,
    description,
    intentTitle,
    primaryQuestion: `${city.name} içinde ${intentTitle.toLocaleLowerCase("tr-TR")} konusunda neye dikkat edilmeli?`,
    aiAnswerBlock,
    intro,
    cityContext,
    processNotes: landing?.localProcessNotes || "Başvuru öncesinde olay kronolojisi, resmi belge tarihi ve süre riski birlikte kontrol edilmelidir.",
    documentNotes: landing?.localDocumentNotes || "Gerekli belgeler konuya göre değişebilir; resmi kayıtlar, tebligatlar ve sözleşmeler ön değerlendirme için ayrıştırılmalıdır.",
    deadlinesNote: `${intentTitle} sürecinde süreler olayın türüne, tebligat tarihine ve başvuru yoluna göre değişebilir. Tarihler gecikmeden kontrol edilmelidir.`,
    costsNote: "Masraf ve giderler dava türüne, harçlara, bilirkişi veya keşif ihtiyacına göre değişebilir. Bu bölüm yalnızca genel bilgilendirme sağlar.",
    localExamples,
    faq,
    contentScore,
    uniquenessScore,
    contentScoreLabel: contentScoreLabel(contentScore),
    uniquenessLabel: uniquenessLabel(uniquenessScore),
    contentBlocks,
    internalLinks: buildInternalLinks(city.slug, service, canonicalPath),
    relatedArticles: relatedArticles
      .filter((article) => article.category === service.title || article.title.toLocaleLowerCase("tr-TR").includes(service.title.toLocaleLowerCase("tr-TR").split(" ")[0] ?? ""))
      .slice(0, 3),
    relatedCalculators: calculators
      .filter((calculator) => matchesCalculator(service.title, calculator.title))
      .slice(0, 3)
  };
}

export async function getIndexableProgrammaticLandingPaths() {
  const landings = await safeRead(() =>
    db.cityServiceLanding.findMany({
      where: {
        isActive: true,
        indexMode: "INDEX",
        contentScore: { gte: 70 },
        uniquenessScore: { gte: 60 },
        city: { isActive: true },
        serviceArea: { isPublished: true }
      },
      include: { city: true }
    })
  );
  return (landings ?? []).map((landing) => `/${landing.city.slug}/${landing.slug}`);
}

export async function getProgrammaticSitemapStats(): Promise<ProgrammaticSitemapStats> {
  const [cityCount, serviceCount, indexableLandings, parentCanonicalCount, thinExcludedCount] = await Promise.all([
    safeRead(() => db.city.count({ where: { isActive: true } })),
    safeRead(() => db.serviceArea.count({ where: { isPublished: true } })),
    safeRead(() => db.cityServiceLanding.count({ where: { isActive: true, indexMode: "INDEX", contentScore: { gte: 70 }, uniquenessScore: { gte: 60 } } })),
    safeRead(() => db.cityServiceLanding.count({ where: { isActive: true, OR: [{ contentScore: { lt: 70 } }, { uniquenessScore: { lt: 60 } }] } })),
    safeRead(() => db.cityServiceLanding.count({ where: { isActive: true, contentScore: { lt: 40 } } }))
  ]);
  const totalCandidateCount = (cityCount ?? 0) * (serviceCount ?? 0);
  const indexableCount = indexableLandings ?? 0;
  return {
    indexableCount,
    noindexCount: Math.max(totalCandidateCount - indexableCount, 0),
    thinExcludedCount: thinExcludedCount ?? 0,
    parentCanonicalCount: parentCanonicalCount ?? 0,
    totalCandidateCount
  };
}

export async function generateProgrammaticSeoAuditIssues() {
  const stats = await getProgrammaticSitemapStats();
  const issues = [
    {
      path: "/programmatic/*",
      issueType: "programmatic-noindex-candidates",
      severity: stats.noindexCount > 100 ? "MEDIUM" : "LOW",
      message: `${stats.noindexCount} şehir + hizmet kombinasyonu içerik derinliği veya özgünlük tamamlanana kadar sitemap dışında/noindex kabul ediliyor.`
    },
    {
      path: "/programmatic/*",
      issueType: "thin-content-protection",
      severity: stats.thinExcludedCount > 0 ? "HIGH" : "LOW",
      message: `Thin content koruması aktif. ${stats.thinExcludedCount} kayıt 40 altı contentScore nedeniyle dışarıda.`
    }
  ] as const;

  for (const issue of issues) {
    await safeRead(() =>
      db.seoAuditIssue.upsert({
        where: { path_issueType: { path: issue.path, issueType: issue.issueType } },
        update: {
          severity: issue.severity,
          message: issue.message
        },
        create: {
          path: issue.path,
          issueType: issue.issueType,
          severity: issue.severity,
          message: issue.message
        }
      })
    );
  }
}

export function calculateContentScore(input: {
  mainText: string;
  faqCount: number;
  documentCount: number;
  processCount: number;
  hasLocalContext: boolean;
  hasExamples: boolean;
  hasAiAnswer: boolean;
  blockCount: number;
}) {
  const textWords = input.mainText.trim().split(/\s+/).filter(Boolean).length;
  return clamp(
    Math.min(25, Math.floor(textWords / 18)) +
      Math.min(15, input.faqCount * 5) +
      Math.min(10, input.documentCount * 2) +
      Math.min(10, input.processCount * 2) +
      (input.hasLocalContext ? 10 : 0) +
      (input.hasExamples ? 10 : 0) +
      (input.hasAiAnswer ? 15 : 0) +
      Math.min(5, input.blockCount * 2)
  );
}

export function calculateUniquenessScore(input: {
  cityName: string;
  title?: string | null;
  description?: string | null;
  customIntro?: string | null;
  localContext?: string | null;
  localFaqCount: number;
  localExamplesCount: number;
}) {
  return clamp(
    (input.localContext ? 20 : 0) +
      (input.customIntro ? 20 : 0) +
      Math.min(15, input.localFaqCount * 8) +
      Math.min(15, input.localExamplesCount * 8) +
      (input.title?.includes(input.cityName) ? 10 : 0) +
      (input.description?.includes(input.cityName) ? 10 : 0) +
      (input.title || input.description ? 10 : 0)
  );
}

export function canonicalRouteSlugForService(serviceSlug: string) {
  return serviceCanonicalSlugs[serviceSlug] ?? serviceSlug;
}

function landingTopic(serviceTitle: string, requestSlug: string, canonicalSlug: string) {
  const special: Record<string, string> = {
    "arazi-davasi": "Arazi Davası",
    "tapu-davasi": "Tapu Davası",
    "tapu-iptal-ve-tescil-davasi": "Tapu İptal ve Tescil Davası",
    "miras-paylasimi": "Miras Paylaşımı",
    "bosanma-davasi": "Boşanma Davası",
    "ise-iade-davasi": "İşe İade Davası",
    "kira-tahliye-davasi": "Kira Tahliye Davası"
  };
  return special[requestSlug] ?? special[canonicalSlug] ?? serviceTitle;
}

function buildDescription(cityName: string, topic: string, searchIntent?: string | null) {
  const intent = searchIntent ? ` ${searchIntent} başlıklarıyla birlikte` : "";
  return `${cityName}'de ${topic.toLocaleLowerCase("tr-TR")} süreci, gerekli belgeler, süre riski ve ön değerlendirme adımları hakkında${intent} ölçülü bilgilendirme alın.`;
}

function buildAiAnswer(cityName: string, topic: string) {
  return `${cityName}'de ${topic.toLocaleLowerCase("tr-TR")} süreci, olayın türüne, resmi belge durumuna, süre riskine ve tarafların konumuna göre değişebilir. Bu sayfa hukuki tavsiye vermez; temel kavramları, hazırlık başlıklarını ve ön görüşmede hangi bilgilerin netleştirileceğini özetler.`;
}

function buildInternalLinks(citySlug: string, service: ServiceAreaSeed, canonicalPath: string) {
  return [
    { title: service.title, href: `/hizmet-alanlari/${service.slug}`, description: "Üst hizmet alanı" },
    { title: "AI ön görüşme", href: `/ai-asistan?category=${encodeURIComponent(service.title)}&sourcePath=${encodeURIComponent(canonicalPath)}`, description: "Ön değerlendirme soruları" },
    { title: "Ön görüşme formu", href: `/on-gorusme?category=${encodeURIComponent(service.title)}&sourcePath=${encodeURIComponent(canonicalPath)}&citySlug=${citySlug}&serviceSlug=${service.slug}`, description: "Lead oluşturma" },
    { title: "Randevu talebi", href: "/randevu", description: "Görüşme planlama" }
  ];
}

function matchesCalculator(serviceTitle: string, calculatorTitle: string) {
  const service = serviceTitle.toLocaleLowerCase("tr-TR");
  const calculator = calculatorTitle.toLocaleLowerCase("tr-TR");
  return service.split(/\s+/).some((part) => part.length > 4 && calculator.includes(part)) ||
    (service.includes("iş") && calculator.includes("tazminat")) ||
    (service.includes("miras") && calculator.includes("miras")) ||
    (service.includes("kira") && calculator.includes("kira"));
}

function template(value: string | null | undefined, cityName: string, serviceTitle: string) {
  return value?.replaceAll("{city}", cityName).replaceAll("{service}", serviceTitle) ?? "";
}

function contentScoreLabel(score: number) {
  if (score < 40) return "Thin content - noindex";
  if (score < 70) return "Index önerilmez";
  return "Indexlenebilir";
}

function uniquenessLabel(score: number) {
  if (score < 40) return "Düşük özgünlük";
  if (score < 60) return "Geliştirilmeli";
  return "Özgünlük yeterli";
}

function mapServiceArea(item: ServiceArea | ServiceAreaSeed): ServiceAreaSeed & { id?: string } {
  return {
    id: "id" in item ? item.id : undefined,
    title: item.title,
    slug: item.slug,
    shortDescription: item.shortDescription,
    longDescription: item.longDescription,
    seoTitle: item.seoTitle,
    seoDescription: item.seoDescription,
    faq: asFaqArray(item.faq),
    requiredDocuments: asStringArray(item.requiredDocuments),
    processSteps: asStringArray(item.processSteps),
    relatedServices: asStringArray(item.relatedServices),
    cityTargetingEnabled: item.cityTargetingEnabled,
    isPublished: item.isPublished,
    order: item.order
  };
}

function fallbackCityToCity(city: { name: string; slug: string; region?: string }): Pick<City, "id" | "name" | "slug" | "region" | "localContext" | "seoTitleTemplate" | "introTemplate"> {
  return {
    id: "",
    name: city.name,
    slug: city.slug,
    region: city.region ?? null,
    localContext: `${city.name} ve çevresindeki hukuki süreçlerde belge hazırlığı ve süre takibi önemlidir.`,
    seoTitleTemplate: "{city} {service}",
    introTemplate: "{city} için {service} konusunda olay tarihi, belge durumu ve süre riski birlikte değerlendirilmelidir."
  };
}

function fallbackServiceToRecord(service: ServiceAreaSeed): ServiceArea {
  return {
    id: "",
    title: service.title,
    slug: service.slug,
    shortDescription: service.shortDescription,
    longDescription: service.longDescription,
    seoTitle: service.seoTitle,
    seoDescription: service.seoDescription,
    faq: service.faq as Prisma.JsonArray,
    requiredDocuments: service.requiredDocuments as Prisma.JsonArray,
    processSteps: service.processSteps as Prisma.JsonArray,
    relatedServices: service.relatedServices as Prisma.JsonArray,
    cityTargetingEnabled: service.cityTargetingEnabled,
    isPublished: service.isPublished,
    order: service.order,
    createdAt: new Date(),
    updatedAt: new Date()
  };
}

function asStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asFaqArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      if (typeof record.question !== "string" || typeof record.answer !== "string") return null;
      return { question: record.question, answer: record.answer };
    })
    .filter((item): item is { question: string; answer: string } => Boolean(item));
}

function clamp(value: number) {
  return Math.max(0, Math.min(100, value));
}

async function safeRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}
