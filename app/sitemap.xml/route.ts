import { renderSitemapIndex, sitemapXmlResponse } from "@/lib/seo/sitemap-index";

export const dynamic = "force-dynamic";

export function GET() {
  return sitemapXmlResponse(renderSitemapIndex());
}
