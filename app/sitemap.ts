import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";
import { shouldDisableIndexing } from "@/lib/config/runtime-environment";
import { db } from "@/lib/db/prisma";
import { getPublicArticles, getPublicCalculatorTools, getPublicGlossaryTerms, getPublicServiceAreas } from "@/lib/content/public-content";
import { getIndexableProgrammaticLandingPaths } from "@/lib/seo/programmatic";

const staticPaths = [
  "/",
  "/hakkimizda",
  "/avukat-rasit-sengun",
  "/hizmet-alanlari",
  "/makaleler",
  "/sss",
  "/hukuk-sozlugu",
  "/hesaplama-araclari",
  "/on-gorusme",
  "/randevu",
  "/iletisim",
  "/kvkk",
  "/cerez-politikasi",
  "/kullanim-sartlari",
  "/ai-asistan"
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (shouldDisableIndexing()) return [];

  const now = new Date();
  const [serviceAreas, articles, glossary, calculatorTools, programmaticPaths, noIndexMetas] = await Promise.all([
    getPublicServiceAreas(),
    getPublicArticles(),
    getPublicGlossaryTerms(),
    getPublicCalculatorTools(),
    getIndexableProgrammaticLandingPaths(),
    safeRead(() => db.seoMeta.findMany({ where: { noIndex: true }, select: { path: true } }))
  ]);
  const noIndexPaths = new Set((noIndexMetas ?? []).map((meta) => meta.path));
  const dynamicPaths = [
    ...serviceAreas.map((service) => `/hizmet-alanlari/${service.slug}`),
    ...programmaticPaths,
    ...articles.map((article) => `/makaleler/${article.slug}`),
    ...glossary.map((term) => `/hukuk-sozlugu/${term.slug}`),
    ...calculatorTools.map((calculator) => `/hesaplama-araclari/${calculator.slug}`)
  ];

  return [...new Set([...staticPaths, ...dynamicPaths])]
    .filter((path) => !noIndexPaths.has(path))
    .map((path) => ({
    url: new URL(path, siteConfig.url).toString(),
    lastModified: now,
    changeFrequency: path === "/" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : 0.7
  }));
}

async function safeRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}
