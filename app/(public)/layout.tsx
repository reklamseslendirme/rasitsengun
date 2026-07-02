import type React from "react";
import { PublicFooter } from "@/components/public/footer";
import { PublicHeader } from "@/components/public/header";
import { MobileBottomCta } from "@/components/public/mobile-bottom-cta";
import { StructuredData } from "@/components/seo/structured-data";
import { organizationJsonLd } from "@/lib/seo/json-ld";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <StructuredData data={organizationJsonLd()} />
      <PublicHeader />
      <main>{children}</main>
      <PublicFooter />
      <MobileBottomCta />
    </>
  );
}
