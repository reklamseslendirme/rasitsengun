import { renderChildSitemap, sitemapXmlResponse } from "@/lib/seo/sitemap-index";

export const dynamic = "force-dynamic";

export async function GET() {
  return sitemapXmlResponse(await renderChildSitemap("city-services"));
}
