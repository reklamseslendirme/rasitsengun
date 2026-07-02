import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/panel", "/giris"]
      }
    ],
    sitemap: new URL("/sitemap.xml", siteConfig.url).toString()
  };
}
