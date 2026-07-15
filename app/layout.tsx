import type { Metadata, Viewport } from "next";
import type React from "react";
import "./globals.css";
import { siteConfig } from "@/config/site";
import { shouldDisableIndexing } from "@/lib/config/runtime-environment";

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: siteConfig.defaultTitle,
    template: `%s | ${siteConfig.shortName}`
  },
  description: siteConfig.description,
  openGraph: {
    type: "website",
    locale: siteConfig.locale,
    url: siteConfig.url,
    siteName: siteConfig.name,
    title: siteConfig.defaultTitle,
    description: siteConfig.description
  },
  twitter: {
    card: "summary_large_image",
    title: siteConfig.defaultTitle,
    description: siteConfig.description
  },
  alternates: {
    canonical: siteConfig.url
  },
  robots: shouldDisableIndexing() ? { index: false, follow: false, nocache: true } : undefined
};

export const viewport: Viewport = {
  themeColor: "#14213d",
  colorScheme: "light"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  );
}
