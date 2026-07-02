import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/public/page-shell";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createMetadata } from "@/lib/seo/metadata";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = createMetadata({
  title: "Hakkımızda",
  description: "Av. Raşit ŞENGÜN hukuk platformu, ofis ve iletişim bilgileri.",
  path: "/hakkimizda"
});

export default function AboutPage() {
  return (
    <PageShell
      eyebrow="Kurumsal"
      title="Hakkımızda"
      description="Bu platform, hukuki süreçlere ilişkin ön bilgilendirme, randevu ve dosya hazırlığı akışlarını düzenli hale getirmek için hazırlanmıştır."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hakkımızda", path: "/hakkimizda" }
      ]}
    >
      <div className="grid gap-8 lg:grid-cols-[1fr_0.45fr]">
        <div className="space-y-5 text-base leading-8 text-muted-foreground">
          <p>
            {siteConfig.shortName} hukuk platformu; ön görüşme talepleri, randevu başvuruları, belge hazırlığı ve hukuki
            bilgilendirme içeriklerini düzenli bir yapı içinde sunmak amacıyla hazırlanmıştır.
          </p>
          <p>
            Platform, avukatlık mesleğinin reklam yasağına uygun, ölçülü ve bilgilendirici bir dil kullanmayı esas alır.
            Hiçbir sayfada sonuç garantisi veya üstünlük iddiası içeren ifade kullanılmaz.
          </p>
          <p>{siteConfig.serviceAreaText}</p>
          <LegalDisclaimer />
          <div className="flex flex-wrap gap-3">
            <Link href="/avukat-rasit-sengun" className={buttonVariants({ variant: "default" })}>
              Avukat profiline git
            </Link>
            <Link href="/iletisim" className={buttonVariants({ variant: "outline" })}>
              İletişim bilgileri
            </Link>
          </div>
        </div>
        <aside className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Ofis bilgileri</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
              <p>Adres: {siteConfig.address}</p>
              <p>Telefon: {siteConfig.phone}</p>
              <p>E-posta: {siteConfig.email}</p>
              <p>Baro: {siteConfig.barAssociation}</p>
            </CardContent>
          </Card>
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
        </aside>
      </div>
    </PageShell>
  );
}
