import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { StructuredData } from "@/components/seo/structured-data";
import { buttonVariants } from "@/components/ui/button";
import { getSmartCta } from "@/lib/marketing/smart-cta";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { getSeoMetadata } from "@/lib/content/public-content";
import { breadcrumbJsonLd, faqJsonLd, localLegalServiceJsonLd, webPageJsonLd } from "@/lib/seo/json-ld";
import { getSeoLandingPage } from "@/lib/seo/landing-pages";

type PageProps = {
  params: Promise<{ sehir: string; hizmetSlug: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { sehir, hizmetSlug } = await params;
  const landing = await getSeoLandingPage(sehir, hizmetSlug);
  if (!landing) return {};

  return getSeoMetadata(landing.canonicalPath, {
    title: landing.title,
    description: landing.description,
    canonical: landing.canonicalUrl,
    noIndex: !landing.shouldIndex,
    ogTitle: landing.title,
    ogDescription: landing.description
  });
}

export default async function CityServicePage({ params }: PageProps) {
  const { sehir, hizmetSlug } = await params;
  const landing = await getSeoLandingPage(sehir, hizmetSlug);
  if (!landing) notFound();

  after(async () => {
    await trackConversionEvent({
      stage: "landing_page",
      sourcePath: landing.canonicalPath,
      citySlug: landing.city.slug,
      serviceSlug: landing.service.slug,
      metadata: {
        requestSlug: landing.requestSlug,
        serviceTitle: landing.service.title,
        contentScore: landing.contentScore,
        uniquenessScore: landing.uniquenessScore,
        indexMode: landing.indexMode
      }
    });
  });

  const cta = getSmartCta({
    cityName: landing.city.name,
    service: landing.service,
    sourcePath: landing.canonicalPath
  });
  const breadcrumbs = [
    { name: "Ana Sayfa", path: "/" },
    { name: landing.service.title, path: `/hizmet-alanlari/${landing.service.slug}` },
    { name: landing.city.name, path: landing.canonicalPath }
  ];

  return (
    <>
      <StructuredData data={breadcrumbJsonLd(breadcrumbs)} />
      <StructuredData data={webPageJsonLd({ title: landing.title, description: landing.description, path: landing.canonicalPath })} />
      <StructuredData data={localLegalServiceJsonLd({
        cityName: landing.city.name,
        serviceTitle: landing.intentTitle,
        description: landing.description,
        path: landing.canonicalPath,
        faq: landing.faq
      })} />
      {landing.faq.length ? <StructuredData data={faqJsonLd(landing.faq)} /> : null}

      <section className="border-b bg-white py-7 md:py-10">
        <div className="container-page grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-stretch">
          <div className="flex flex-col justify-center space-y-4 lg:py-2">
            <p className="text-sm font-medium uppercase tracking-[0.16em] text-bronze-700">Yerel bilgilendirme</p>
            <h1 className="max-w-4xl text-3xl font-semibold leading-tight tracking-normal md:text-5xl">{landing.title}</h1>
            <p className="max-w-3xl text-base leading-7 text-muted-foreground md:text-lg md:leading-8">{landing.description}</p>
            <div className="flex flex-wrap gap-2 pt-1 text-xs font-medium text-muted-foreground">
              <span className="rounded-full bg-secondary px-3 py-2">{landing.city.name}</span>
              <span className="rounded-full bg-secondary px-3 py-2">{landing.intentTitle}</span>
              <span className="rounded-full bg-secondary px-3 py-2">Ön bilgilendirme</span>
            </div>
          </div>
          <LandingCtaCard cta={cta} hero />
        </div>
      </section>

      <section className="container-page py-7 md:py-10">
        <div className="grid gap-8 lg:grid-cols-[1fr_0.36fr]">
          <div className="space-y-6 md:space-y-8">
            <LegalDisclaimer />

            <section className="rounded-lg border bg-white p-4 sm:p-5">
              <h2 className="text-xl font-semibold">Kısa Cevap</h2>
              <p className="mt-3 text-base leading-7 text-muted-foreground md:leading-8">{landing.aiAnswerBlock}</p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-semibold">{landing.primaryQuestion}</h2>
              <p className="text-base leading-7 text-muted-foreground md:leading-8">{landing.intro}</p>
              <p className="text-base leading-7 text-muted-foreground md:leading-8">{landing.service.longDescription}</p>
            </section>

            <section className="rounded-lg border bg-secondary p-4 sm:p-5">
              <h2 className="text-lg font-semibold">{landing.city.name} özel bağlam</h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">{landing.cityContext}</p>
            </section>

            <section className="grid gap-4 md:grid-cols-2">
              <InfoBlock title="Bu süreç nasıl ilerler?" items={landing.service.processSteps} note={landing.processNotes} />
              <InfoBlock title="Gerekli belgeler" items={landing.service.requiredDocuments} note={landing.documentNotes} />
            </section>

            <section className="grid gap-4 md:grid-cols-2">
              <TextBlock title="Süreler ve dikkat edilmesi gerekenler" content={landing.deadlinesNote} />
              <TextBlock title="Masraf ve riskler" content={landing.costsNote} />
            </section>

            {landing.localExamples.length ? (
              <section className="rounded-lg border bg-white p-4 sm:p-5">
                <h2 className="text-xl font-semibold">Örnek senaryolar</h2>
                <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                  {landing.localExamples.map((example) => (
                    <li key={example}>{example}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            {landing.faq.length ? (
              <section className="space-y-3">
                <h2 className="text-xl font-semibold">Sık sorulan sorular</h2>
                <div className="divide-y rounded-lg border bg-white">
                  {landing.faq.map((faq) => (
                    <details key={faq.question} className="p-5">
                      <summary className="cursor-pointer font-medium">{faq.question}</summary>
                      <p className="mt-3 text-sm leading-6 text-muted-foreground">{faq.answer}</p>
                    </details>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="grid gap-4 md:grid-cols-2">
              <LinkList title="İlgili bağlantılar" links={landing.internalLinks} />
              <LinkList
                title="İlgili içerikler"
                links={[
                  ...landing.relatedArticles.map((article) => ({
                    title: article.title,
                    href: `/makaleler/${article.slug}`,
                    description: article.excerpt
                  })),
                  ...landing.relatedCalculators.map((calculator) => ({
                    title: calculator.title,
                    href: `/hesaplama-araclari/${calculator.slug}`,
                    description: calculator.description
                  }))
                ]}
                emptyText="Bu konu için özel makale veya hesaplama aracı eklendiğinde burada görünecek."
              />
            </section>
          </div>

          <aside className="hidden space-y-5 lg:block">
            <div className="rounded-lg border bg-secondary p-5">
              <h2 className="text-lg font-semibold">Ön değerlendirme akışı</h2>
              <ul className="mt-3 space-y-3 text-sm leading-6 text-muted-foreground">
                <li>Olay özeti ve ilgili belgeler güvenli biçimde alınır.</li>
                <li>Randevu öncesi süre, görev ve belge başlıkları ayrıştırılır.</li>
                <li>Avukat incelemesi olmadan kesin hukuki sonuç bildirilmez.</li>
              </ul>
            </div>
            <div className="rounded-lg border bg-white p-5">
              <h2 className="text-lg font-semibold">Hızlı bağlantılar</h2>
              <div className="mt-4 grid gap-3">
                <Link href="/randevu" className={buttonVariants({ variant: "accent", size: "lg", className: "w-full justify-start" })}>Randevu Al</Link>
                <Link href="/on-gorusme" className={buttonVariants({ variant: "outline", size: "lg", className: "w-full justify-start" })}>Ön Görüşme Talebi</Link>
              </div>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}

function LandingCtaCard({ cta, hero = false }: { cta: ReturnType<typeof getSmartCta>; hero?: boolean }) {
  return (
    <div className={`rounded-lg border bg-white p-4 shadow-sm sm:p-5 ${hero ? "lg:flex lg:flex-col lg:justify-center" : ""}`}>
      <h2 className="text-xl font-semibold">{cta.title}</h2>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">{cta.description}</p>
      <div className="mt-5 grid gap-3">
        <Link href={cta.primaryHref} className={buttonVariants({ variant: "accent", size: "lg", className: "w-full justify-start" })}>{cta.primaryLabel}</Link>
        <Link href={cta.secondaryHref} className={buttonVariants({ variant: "outline", size: "lg", className: "w-full justify-start" })}>{cta.secondaryLabel}</Link>
      </div>
    </div>
  );
}

function InfoBlock({ title, items, note }: { title: string; items: string[]; note: string }) {
  return (
    <div className="rounded-lg border bg-white p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">{note}</p>
      <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}

function TextBlock({ title, content }: { title: string; content: string }) {
  return (
    <div className="rounded-lg border bg-white p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">{content}</p>
    </div>
  );
}

function LinkList({ title, links, emptyText = "Kayıt bulunamadı." }: { title: string; links: Array<{ title: string; href: string; description?: string }>; emptyText?: string }) {
  return (
    <div className="rounded-lg border bg-white p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {links.length ? (
        <ul className="mt-3 space-y-3 text-sm leading-6">
          {links.map((link) => (
            <li key={`${link.href}-${link.title}`}>
              <Link href={link.href} className="block rounded-md border bg-secondary/60 p-3 font-medium text-primary transition-colors hover:bg-secondary">
                {link.title}
                {link.description ? <span className="mt-1 block font-normal text-muted-foreground">{link.description}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{emptyText}</p>
      )}
    </div>
  );
}
