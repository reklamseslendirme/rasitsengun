import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";
import { shouldDisableIndexing } from "@/lib/config/runtime-environment";

export default function robots(): MetadataRoute.Robots {
  if (shouldDisableIndexing()) {
    return {
      rules: [
        {
          userAgent: "*",
          disallow: "/"
        }
      ]
    };
  }

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/panel", "/giris", "/cikis", "/api", "/uploads"]
      }
    ],
    sitemap: new URL("/sitemap.xml", siteConfig.url).toString()
  };
}
