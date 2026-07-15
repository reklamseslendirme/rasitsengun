import type { Metadata } from "next";
import { siteConfig } from "@/config/site";
import { shouldDisableIndexing } from "@/lib/config/runtime-environment";
import { absoluteUrl } from "@/lib/utils";

export function createMetadata(input: {
  title: string;
  description: string;
  path?: string;
  canonical?: string;
  noIndex?: boolean;
  ogTitle?: string;
  ogDescription?: string;
}): Metadata {
  const url = input.canonical ?? absoluteUrl(input.path ?? "/");
  const title = input.title.includes(siteConfig.shortName) ? { absolute: input.title } : input.title;
  const ogTitle = input.ogTitle ?? input.title;
  const ogDescription = input.ogDescription ?? input.description;
  const noIndex = input.noIndex || shouldDisableIndexing();

  return {
    title,
    description: input.description,
    alternates: {
      canonical: url
    },
    robots: noIndex ? { index: false, follow: false, nocache: true } : undefined,
    openGraph: {
      type: "website",
      locale: siteConfig.locale,
      url,
      siteName: siteConfig.name,
      title: ogTitle,
      description: ogDescription
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description: ogDescription
    }
  };
}
