import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, Bot, LockKeyhole, ShieldCheck } from "lucide-react";
import { ArticleList } from "@/components/public/article-list";
import { CalculatorHighlights } from "@/components/public/calculator-highlights";
import { FAQAccordion } from "@/components/public/faq-accordion";
import { Hero } from "@/components/public/hero";
import { ProcessTimeline } from "@/components/public/process-timeline";
import { SectionHeading } from "@/components/public/section-heading";
import { ServiceGrid } from "@/components/public/service-grid";
import { StructuredData } from "@/components/seo/structured-data";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getPublicFaqs, getSeoMetadata } from "@/lib/content/public-content";
import { faqJsonLd } from "@/lib/seo/json-ld";

export function generateMetadata(): Promise<Metadata> {
  return getSeoMetadata("/", {
    title: "Hukuki Bilgilendirme ve Randevu",
    description: "Ön görüşme, randevu ve hukuki bilgilendirme platformu."
  });
}

const securityCards = [
  ["KVKK onayı", "Kişisel veri işleme süreçleri açık onay akışlarıyla kayıt altına alınır.", ShieldCheck],
  ["Güvenli oturum", "Admin ve müvekkil alanları role based access control ile korunur.", LockKeyhole],
  ["Audit izi", "Kritik kayıt ve giriş işlemleri audit log altyapısına yazılır.", ShieldCheck]
] as const;

export default async function HomePage() {
  const homeFaqs = await getPublicFaqs(4);

  return (
    <>
      <StructuredData data={faqJsonLd(homeFaqs)} />
      <Hero />
      <section className="border-y bg-white py-14">
        <div className="container-page grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="text-2xl font-semibold">Hızlı ön görüşme talebi</h2>
            <p className="mt-2 text-muted-foreground">
              Kategori, olay özeti ve süre riski bilgilerini güvenli şekilde iletin.
            </p>
          </div>
          <Link href="/on-gorusme" className={buttonVariants({ variant: "default", size: "lg" })}>
            Formu başlat
            <ArrowRight className="h-5 w-5" aria-hidden />
          </Link>
        </div>
      </section>
      <section className="container-page space-y-8 py-16">
        <SectionHeading
          eyebrow="Hizmet alanları"
          title="Hukuki konular için ölçülü ve bilgilendirici başlangıç sayfaları"
          description="Her başlıkta süreç adımları, sık sorulan sorular ve gerekli belge listesi panelden güncellenebilir."
        />
        <ServiceGrid limit={9} />
        <Link href="/hizmet-alanlari" className={buttonVariants({ variant: "outline" })}>
          Tüm hizmet alanları
        </Link>
      </section>
      <section className="bg-white py-16">
        <div className="container-page grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <SectionHeading
            eyebrow="AI destekli ön hazırlık"
            title="AI asistan dosya özeti hazırlar, hukuki tavsiye vermez"
            description="Asistan, hukuki tavsiye vermeden olay tarihi, belge durumu ve randevu hazırlığı için gerekli bilgileri düzenlemeye yardımcı olur."
          />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-bronze-700" aria-hidden />
                Güvenli asistan akışı
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm leading-6 text-muted-foreground">
              <p>Kategori, olay tarihi, tebligat/dava/icra bilgisi ve kullanıcının hedefi sorulur.</p>
              <p>Acil süre riski algılanırsa randevu ve belge hazırlığına yönlendirme yapılır.</p>
              <Link href="/ai-asistan" className="font-medium text-primary underline">
                AI asistanı aç
              </Link>
            </CardContent>
          </Card>
        </div>
      </section>
      <section className="container-page space-y-8 py-16">
        <SectionHeading eyebrow="Süreç" title="Hukuki süreç nasıl işler?" />
        <ProcessTimeline />
      </section>
      <section className="bg-white py-16">
        <div className="container-page space-y-8">
          <SectionHeading
            eyebrow="Araçlar"
            title="Hesaplama ve süre kontrol araçları"
            description="Araçlar yaklaşık ve bilgilendirici sonuçlar üretir; somut dosya için avukat değerlendirmesi gerekir."
          />
          <CalculatorHighlights />
        </div>
      </section>
      <section className="container-page grid gap-8 py-16 lg:grid-cols-2">
        <div className="space-y-6">
          <SectionHeading eyebrow="SSS" title="Sıkça sorulan sorular" />
          <FAQAccordion limit={4} />
        </div>
        <div className="space-y-6">
          <SectionHeading eyebrow="Makaleler" title="Güncel bilgilendirme içerikleri" />
          <ArticleList limit={2} />
        </div>
      </section>
      <section className="border-y bg-primary py-14 text-primary-foreground">
        <div className="container-page grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="text-2xl font-semibold">Randevu talebi oluşturun</h2>
            <p className="mt-2 text-primary-foreground/80">
              Talebiniz admin panelinde bekleyen randevu olarak kayıt altına alınır.
            </p>
          </div>
          <Link href="/randevu" className={buttonVariants({ variant: "accent", size: "lg" })}>
            Randevu formu
          </Link>
        </div>
      </section>
      <section className="container-page grid gap-4 py-16 md:grid-cols-3">
        {securityCards.map(([title, description, Icon]) => (
          <Card key={String(title)}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Icon className="h-5 w-5 text-sage-600" aria-hidden />
                {title}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-6 text-muted-foreground">{description}</p>
            </CardContent>
          </Card>
        ))}
      </section>
    </>
  );
}
