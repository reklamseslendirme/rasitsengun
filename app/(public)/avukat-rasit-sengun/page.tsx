import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/public/page-shell";
import { StructuredData } from "@/components/seo/structured-data";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createMetadata } from "@/lib/seo/metadata";
import { personJsonLd } from "@/lib/seo/json-ld";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = createMetadata({
  title: "Av. Raşit ŞENGÜN",
  description: "Av. Raşit ŞENGÜN profil, eğitim, baro ve iletişim bilgileri.",
  path: "/avukat-rasit-sengun"
});

export default function LawyerProfilePage() {
  return (
    <PageShell
      eyebrow="Profil"
      title="Av. Raşit ŞENGÜN"
      description="Hukuki süreçlere ilişkin ön bilgilendirme ve randevu talepleri Av. Raşit ŞENGÜN hukuk platformu üzerinden alınır."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Av. Raşit ŞENGÜN", path: "/avukat-rasit-sengun" }
      ]}
    >
      <StructuredData data={personJsonLd()} />
      <div className="grid gap-8 lg:grid-cols-[0.45fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Profil bilgileri</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
            <p>Eğitim: {siteConfig.education}</p>
            <p>Baro: {siteConfig.barAssociation}</p>
            <p>Telefon: {siteConfig.phone}</p>
            <p>E-posta: {siteConfig.email}</p>
            <p>Adres: {siteConfig.address}</p>
          </CardContent>
        </Card>
        <div className="space-y-6 text-base leading-8 text-muted-foreground">
          <p>
            {siteConfig.shortName}, hukuki süreçlere ilişkin ön bilgilendirme, randevu talebi ve dosya hazırlığı
            başlıklarında ölçülü ve bilgilendirici bir iletişim yaklaşımı benimser.
          </p>
          <p>{siteConfig.serviceAreaText}</p>
          <Card>
            <CardHeader>
              <CardTitle>Çalışan avukatlar</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-2 text-sm text-muted-foreground">
                {siteConfig.teamLawyers.map((lawyer) => (
                  <li key={lawyer}>{lawyer}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <LegalDisclaimer />
          <div className="flex flex-wrap gap-3">
            <Link href="/randevu" className={buttonVariants({ variant: "accent" })}>
              Randevu talebi oluştur
            </Link>
            <Link href="/iletisim" className={buttonVariants({ variant: "outline" })}>
              İletişim bilgileri
            </Link>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
