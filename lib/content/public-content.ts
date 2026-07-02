import "server-only";
import type { Metadata } from "next";
import type { Article, CalculatorTool, FAQ, GlossaryTerm, ServiceArea, SiteSetting } from "@prisma/client";
import { articles as fallbackArticles, calculators as fallbackCalculators, faqs as fallbackFaqs, glossary as fallbackGlossary, pageMetas } from "@/config/content";
import { serviceAreas as fallbackServiceAreas, type ServiceAreaSeed } from "@/config/service-areas";
import { siteConfig } from "@/config/site";
import { db } from "@/lib/db/prisma";
import { createMetadata } from "@/lib/seo/metadata";

export type PublicArticle = {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  isPublished?: boolean;
  publishedAt?: Date | null;
};

export type PublicFaq = {
  question: string;
  answer: string;
  category?: string;
  order?: number;
};

export type PublicGlossaryTerm = {
  term: string;
  slug: string;
  definition: string;
  content?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
};

export type PublicCalculatorTool = {
  title: string;
  slug: string;
  category: string;
  description: string;
  seoTitle: string;
  seoDescription: string;
  disclaimer: string;
  formulaVersion: string;
  isPublished: boolean;
};

export type PublicSiteSettings = {
  siteName: string;
  lawyerName: string;
  phone: string;
  email: string;
  address: string;
  barAssociation: string;
  heroTitle: string;
  heroDescription: string;
  aiDisclaimer: string;
  appointmentEnabled: boolean;
};

export async function getPublicServiceAreas(limit?: number): Promise<ServiceAreaSeed[]> {
  const dbItems = await safeRead(() =>
    db.serviceArea.findMany({
      where: { isPublished: true },
      orderBy: [{ order: "asc" }, { title: "asc" }]
    })
  );
  const items = dbItems?.length ? dbItems.map(mapServiceArea) : fallbackServiceAreas;
  return limit ? items.slice(0, limit) : items;
}

export async function getPublicServiceArea(slug: string): Promise<ServiceAreaSeed | null> {
  const dbItem = await safeRead(() => db.serviceArea.findFirst({ where: { slug, isPublished: true } }));
  if (dbItem) return mapServiceArea(dbItem);
  return fallbackServiceAreas.find((item) => item.slug === slug) ?? null;
}

export async function getPublicArticles(limit?: number): Promise<PublicArticle[]> {
  const dbItems = await safeRead(() =>
    db.article.findMany({
      where: { isPublished: true },
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }]
    })
  );
  const items = dbItems?.length ? dbItems.map(mapArticle) : fallbackArticles;
  return limit ? items.slice(0, limit) : items;
}

export async function getPublicArticle(slug: string): Promise<PublicArticle | null> {
  const dbItem = await safeRead(() => db.article.findFirst({ where: { slug, isPublished: true } }));
  if (dbItem) return mapArticle(dbItem);
  return fallbackArticles.find((item) => item.slug === slug) ?? null;
}

export async function getPublicFaqs(limit?: number): Promise<PublicFaq[]> {
  const dbItems = await safeRead(() =>
    db.fAQ.findMany({
      where: { isPublished: true },
      orderBy: [{ order: "asc" }, { question: "asc" }]
    })
  );
  const items = dbItems?.length ? dbItems.map(mapFaq) : fallbackFaqs;
  return limit ? items.slice(0, limit) : items;
}

export async function getPublicGlossaryTerms(): Promise<PublicGlossaryTerm[]> {
  const dbItems = await safeRead(() =>
    db.glossaryTerm.findMany({
      where: { isPublished: true },
      orderBy: [{ term: "asc" }]
    })
  );
  return dbItems?.length ? dbItems.map(mapGlossaryTerm) : fallbackGlossary.map((item) => ({ ...item, content: item.definition }));
}

export async function getPublicGlossaryTerm(slug: string): Promise<PublicGlossaryTerm | null> {
  const dbItem = await safeRead(() => db.glossaryTerm.findFirst({ where: { slug, isPublished: true } }));
  if (dbItem) return mapGlossaryTerm(dbItem);
  const fallback = fallbackGlossary.find((item) => item.slug === slug);
  return fallback ? { ...fallback, content: fallback.definition } : null;
}

export async function getPublicCalculatorTools(limit?: number): Promise<PublicCalculatorTool[]> {
  const dbItems = await safeRead(() =>
    db.calculatorTool.findMany({
      where: { isPublished: true },
      orderBy: [{ category: "asc" }, { title: "asc" }]
    })
  );
  const items = dbItems?.length ? dbItems.map(mapCalculatorTool) : fallbackCalculators.map(mapFallbackCalculator);
  return limit ? items.slice(0, limit) : items;
}

export async function getPublicCalculatorTool(slug: string): Promise<PublicCalculatorTool | null> {
  const dbItem = await safeRead(() => db.calculatorTool.findFirst({ where: { slug, isPublished: true } }));
  if (dbItem) return mapCalculatorTool(dbItem);
  const fallback = fallbackCalculators.find((item) => item.slug === slug && item.isPublished !== false);
  return fallback ? mapFallbackCalculator(fallback) : null;
}

export async function getSeoMetadata(
  path: string,
  fallback: { title: string; description: string; noIndex?: boolean; canonical?: string; ogTitle?: string; ogDescription?: string }
): Promise<Metadata> {
  const dbMeta = await safeRead(() => db.seoMeta.findUnique({ where: { path } }));
  if (dbMeta) {
    return createMetadata({
      title: dbMeta.title,
      description: dbMeta.description,
      path: dbMeta.path,
      canonical: dbMeta.canonical ?? undefined,
      noIndex: dbMeta.noIndex,
      ogTitle: dbMeta.ogTitle ?? undefined,
      ogDescription: dbMeta.ogDescription ?? undefined
    });
  }

  const configMeta = pageMetas.find((meta) => meta.path === path);
  return createMetadata({
    title: configMeta?.title ?? fallback.title,
    description: configMeta?.description ?? fallback.description,
    path,
    canonical: fallback.canonical,
    noIndex: fallback.noIndex,
    ogTitle: fallback.ogTitle,
    ogDescription: fallback.ogDescription
  });
}

export async function getPublicSiteSettings(): Promise<PublicSiteSettings> {
  const settings = await safeRead(() => db.siteSetting.findMany());
  const map = new Map((settings ?? []).map((setting) => [setting.key, setting]));

  return {
    siteName: settingValue(map.get("site-name"), "Av. Raşit ŞENGÜN"),
    lawyerName: settingValue(map.get("lawyer-name"), "Av. Raşit ŞENGÜN"),
    phone: settingValue(map.get("phone"), siteConfig.phone),
    email: settingValue(map.get("email"), siteConfig.email),
    address: settingValue(map.get("address"), siteConfig.address),
    barAssociation: settingValue(map.get("bar-association"), siteConfig.barAssociation),
    heroTitle: settingValue(
      map.get("hero-title"),
      "Av. Raşit ŞENGÜN ile hukuki süreçleriniz için ön bilgilendirme ve randevu talebi oluşturun."
    ),
    heroDescription: settingValue(
      map.get("hero-description"),
      "Hukuki bilgilendirme, ön görüşme ve randevu talebi için güvenli bir başlangıç alanı."
    ),
    aiDisclaimer: settingValue(map.get("ai-disclaimer"), "Bu içerik hukuki tavsiye değildir, avukat incelemesi gerekir."),
    appointmentEnabled: settingBoolean(map.get("appointment-enabled"), true)
  };
}

async function safeRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

function mapServiceArea(item: ServiceArea): ServiceAreaSeed {
  return {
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

function mapArticle(item: Article): PublicArticle {
  return {
    title: item.title,
    slug: item.slug,
    excerpt: item.excerpt,
    content: item.content,
    category: item.category,
    seoTitle: item.seoTitle,
    seoDescription: item.seoDescription,
    isPublished: item.isPublished,
    publishedAt: item.publishedAt
  };
}

function mapFaq(item: FAQ): PublicFaq {
  return {
    question: item.question,
    answer: item.answer,
    category: item.category,
    order: item.order
  };
}

function mapGlossaryTerm(item: GlossaryTerm): PublicGlossaryTerm {
  return {
    term: item.term,
    slug: item.slug,
    definition: item.definition,
    content: item.content,
    seoTitle: item.seoTitle,
    seoDescription: item.seoDescription
  };
}

function mapCalculatorTool(item: CalculatorTool): PublicCalculatorTool {
  return {
    title: item.title,
    slug: item.slug,
    category: item.category,
    description: item.description,
    seoTitle: item.seoTitle,
    seoDescription: item.seoDescription,
    disclaimer: item.disclaimer,
    formulaVersion: item.formulaVersion,
    isPublished: item.isPublished
  };
}

function mapFallbackCalculator(item: (typeof fallbackCalculators)[number]): PublicCalculatorTool {
  return {
    title: item.title,
    slug: item.slug,
    category: item.category,
    description: item.description,
    seoTitle: item.seoTitle ?? item.title,
    seoDescription: item.seoDescription ?? item.description,
    disclaimer: item.disclaimer ?? "Bu hesaplama yaklaşık ve bilgilendirme amaçlıdır. Kesin değerlendirme için belge, sözleşme ve somut olay avukat tarafından incelenmelidir.",
    formulaVersion: item.formulaVersion ?? "v1",
    isPublished: item.isPublished ?? true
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

function settingValue(setting: SiteSetting | undefined, fallback: string) {
  const value = extractSettingValue(setting);
  if (typeof value !== "string" || value.length === 0 || isLegacyPublicPlaceholder(value)) {
    return publicSettingFallback(setting?.key, fallback);
  }
  return value;
}

function publicSettingFallback(key: string | undefined, fallback: string) {
  if (key === "site-name") return siteConfig.name;
  if (key === "lawyer-name") return siteConfig.shortName;
  if (key === "phone") return siteConfig.phone;
  if (key === "email") return siteConfig.email;
  if (key === "address") return siteConfig.address;
  if (key === "bar-association") return siteConfig.barAssociation;
  return isLegacyPublicPlaceholder(fallback) ? siteConfig.shortName : fallback;
}

function isLegacyPublicPlaceholder(value: string) {
  return /Yakında eklenecektir|placeholder|geçici biyografi|İstanbul\s*\/\s*Üsküdar|İstanbul 2 Nolu Barosu/i.test(value);
}

function settingBoolean(setting: SiteSetting | undefined, fallback: boolean) {
  const value = extractSettingValue(setting);
  return typeof value === "boolean" ? value : fallback;
}

function extractSettingValue(setting: SiteSetting | undefined): unknown {
  if (!setting) return undefined;
  if (setting.value && typeof setting.value === "object" && !Array.isArray(setting.value)) {
    return (setting.value as Record<string, unknown>).value;
  }
  return setting.value;
}
