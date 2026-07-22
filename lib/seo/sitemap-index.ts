import "server-only";

import { pageMetas } from "@/config/content";
import { siteConfig } from "@/config/site";
import { shouldDisableIndexing } from "@/lib/config/runtime-environment";
import { db } from "@/lib/db/prisma";

export const childSitemapRoutes = [
  "/sitemaps/pages.xml",
  "/sitemaps/services.xml",
  "/sitemaps/city-services-1.xml",
  "/sitemaps/articles.xml",
  "/sitemaps/faqs.xml",
  "/sitemaps/glossary.xml"
] as const;

export type ChildSitemapKind = "pages" | "services" | "city-services" | "articles" | "faqs" | "glossary";

type SitemapUrl = {
  loc: string;
  lastmod: Date;
};

type PublicationTarget = {
  cityServiceLanding?: { slug: string; isActive: boolean; indexMode: string; city?: { slug: string; isActive: boolean } | null } | null;
  serviceArea?: { slug: string; isPublished: boolean } | null;
  article?: { slug: string; isPublished: boolean } | null;
  faq?: { isPublished: boolean } | null;
  glossaryTerm?: { slug: string; isPublished: boolean } | null;
} | null;

const staticPublicPaths = [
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
  "/kullanim-sartlari"
];

export function sitemapXmlResponse(xml: string) {
  return new Response(xml, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300"
    }
  });
}

export function renderSitemapIndex() {
  const now = new Date().toISOString();
  const body = childSitemapRoutes
    .map((route) => "  <sitemap><loc>" + escapeXml(absolute(route)) + "</loc><lastmod>" + now + "</lastmod></sitemap>")
    .join("\n");
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<sitemapindex xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n" + body + "\n</sitemapindex>\n";
}

export async function renderChildSitemap(kind: ChildSitemapKind) {
  if (shouldDisableIndexing()) return renderUrlset([]);
  const urls = kind === "pages" ? await staticPageUrls() : await publishedEditorialUrls(kind);
  return renderUrlset(dedupe(urls));
}

async function staticPageUrls(): Promise<SitemapUrl[]> {
  const noIndexRows = await safeRead(() => db.seoMeta.findMany({ where: { noIndex: true }, select: { path: true, updatedAt: true } }));
  const noIndex = new Set((noIndexRows ?? []).map((row) => row.path));
  const metas = new Map(pageMetas.map((meta) => [meta.path, meta]));
  const now = new Date();
  return staticPublicPaths
    .filter((path) => !noIndex.has(path))
    .filter((path) => isValidPath(path))
    .map((path) => ({ loc: absolute(path), lastmod: metas.has(path) ? now : now }));
}

async function publishedEditorialUrls(kind: ChildSitemapKind): Promise<SitemapUrl[]> {
  const family = familyForKind(kind);
  const publications = await safeRead(() =>
    db.editorialPublication.findMany({
      where: {
        action: "PUBLISHED",
        editorialItem: {
          workflowStatus: "PUBLISHED",
          contentFamily: family,
          publicVisibilityAllowed: true
        }
      },
      orderBy: { createdAt: "desc" },
      include: {
        editorialRevision: { select: { revisionNumber: true, structuredMetadata: true, createdAt: true } },
        editorialItem: {
          select: {
            currentRevisionNumber: true,
            updatedAt: true,
            target: {
              select: {
                cityServiceLanding: { select: { slug: true, isActive: true, indexMode: true, city: { select: { slug: true, isActive: true } } } },
                serviceArea: { select: { slug: true, isPublished: true } },
                article: { select: { slug: true, isPublished: true } },
                faq: { select: { isPublished: true } },
                glossaryTerm: { select: { slug: true, isPublished: true } }
              }
            }
          }
        }
      }
    })
  );
  return (publications ?? [])
    .filter((publication) => publication.editorialItem.currentRevisionNumber === publication.editorialRevision.revisionNumber)
    .map((publication) => {
      const path = pathForPublication(kind, publication.editorialItem.target);
      const metadata = publication.editorialRevision.structuredMetadata;
      const noindex = metadata && typeof metadata === "object" && !Array.isArray(metadata) && (metadata as Record<string, unknown>).noindex === true;
      if (!path || noindex || !isValidPath(path)) return null;
      return {
        loc: absolute(path),
        lastmod: publication.publishedAt ?? publication.editorialItem.updatedAt ?? publication.editorialRevision.createdAt
      };
    })
    .filter((item): item is SitemapUrl => Boolean(item));
}

function familyForKind(kind: ChildSitemapKind) {
  if (kind === "services") return "SERVICE_AREA";
  if (kind === "city-services") return "PROGRAMMATIC_LANDING";
  if (kind === "articles") return "ARTICLE";
  if (kind === "faqs") return "FAQ";
  if (kind === "glossary") return "GLOSSARY_TERM";
  return "SERVICE_AREA";
}

function pathForPublication(kind: ChildSitemapKind, target: PublicationTarget) {
  if (!target) return null;
  if (kind === "city-services" && target.cityServiceLanding?.isActive && target.cityServiceLanding.indexMode === "INDEX" && target.cityServiceLanding.city?.isActive) return "/" + target.cityServiceLanding.city.slug + "/" + target.cityServiceLanding.slug;
  if (kind === "services" && target.serviceArea?.isPublished) return "/hizmet-alanlari/" + target.serviceArea.slug;
  if (kind === "articles" && target.article?.isPublished) return "/makaleler/" + target.article.slug;
  if (kind === "faqs" && target.faq?.isPublished) return "/sss";
  if (kind === "glossary" && target.glossaryTerm?.isPublished) return "/hukuk-sozlugu/" + target.glossaryTerm.slug;
  return null;
}

function renderUrlset(urls: SitemapUrl[]) {
  const body = urls
    .map((item) => "  <url><loc>" + escapeXml(item.loc) + "</loc><lastmod>" + item.lastmod.toISOString() + "</lastmod></url>")
    .join("\n");
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n" + body + "\n</urlset>\n";
}

function dedupe(urls: SitemapUrl[]) {
  const seen = new Set<string>();
  const result: SitemapUrl[] = [];
  for (const item of urls) {
    if (seen.has(item.loc)) continue;
    seen.add(item.loc);
    result.push(item);
  }
  return result;
}

function absolute(path: string) {
  return new URL(path, siteConfig.url).toString().replace(/^http:\/\//i, "https://");
}

function isValidPath(path: string) {
  return path.startsWith("/") && !path.includes("//") && !/[\s<>]/.test(path);
}

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

async function safeRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}
