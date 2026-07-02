import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { StructuredData } from "@/components/seo/structured-data";
import { FAQAccordion } from "@/components/public/faq-accordion";
import { PageShell } from "@/components/public/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { programmaticServiceAliases } from "@/config/programmatic-seo";
import { getPublicServiceArea, getPublicServiceAreas, getSeoMetadata } from "@/lib/content/public-content";
import { faqJsonLd, serviceLegalServiceJsonLd } from "@/lib/seo/json-ld";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateStaticParams() {
  const services = await getPublicServiceAreas();
  const serviceParams = services.map((service) => ({ slug: service.slug }));
  const aliasParams = Object.keys(programmaticServiceAliases).map((slug) => ({ slug }));
  return [...serviceParams, ...aliasParams];
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const service = await getPublicServiceArea(programmaticServiceAliases[slug] ?? slug);
  if (!service) return {};

  return getSeoMetadata(`/hizmet-alanlari/${service.slug}`, {
    title: service.seoTitle,
    description: service.seoDescription
  });
}

export default async function ServiceDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const service = await getPublicServiceArea(programmaticServiceAliases[slug] ?? slug);
  if (!service) notFound();

  return (
    <PageShell
      eyebrow="Hizmet alanı"
      title={service.title}
      description={service.shortDescription}
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hizmet Alanları", path: "/hizmet-alanlari" },
        { name: service.title, path: `/hizmet-alanlari/${service.slug}` }
      ]}
    >
      <StructuredData data={serviceLegalServiceJsonLd({
        serviceTitle: service.title,
        description: service.shortDescription,
        path: `/hizmet-alanlari/${service.slug}`,
        faq: service.faq
      })} />
      <StructuredData data={faqJsonLd(service.faq)} />
      <div className="grid gap-8 lg:grid-cols-[1fr_0.4fr]">
        <article className="space-y-8">
          <LegalDisclaimer />
          <p className="text-base leading-8 text-muted-foreground">{service.longDescription}</p>
          <section className="rounded-lg border bg-white p-5">
            <h2 className="text-xl font-semibold">Süreç adımları</h2>
            <ol className="mt-4 grid gap-3">
              {service.processSteps.map((step, index) => (
                <li key={step} className="flex gap-3 text-sm leading-6">
                  <span className="font-semibold text-bronze-700">{index + 1}.</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </section>
          <section className="rounded-lg border bg-white p-5">
            <h2 className="text-xl font-semibold">Gerekli olabilecek belgeler</h2>
            <ul className="mt-4 grid gap-2 text-sm leading-6 text-muted-foreground">
              {service.requiredDocuments.map((document) => (
                <li key={document}>{document}</li>
              ))}
            </ul>
          </section>
          <FAQAccordion limit={2} items={service.faq} />
        </article>
        <aside className="space-y-4">
          <div className="rounded-lg border bg-white p-5">
            <h2 className="font-semibold">Ön görüşme</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Olay tarihi ve varsa tebligat bilgilerini paylaşarak ön görüşme talebi oluşturabilirsiniz.
            </p>
            <Link href="/on-gorusme" className={buttonVariants({ variant: "default", className: "mt-4 w-full" })}>
              Ön görüşme formu
            </Link>
          </div>
          <Link href="/randevu" className={buttonVariants({ variant: "accent", className: "w-full" })}>
            Randevu talebi
          </Link>
        </aside>
      </div>
    </PageShell>
  );
}
