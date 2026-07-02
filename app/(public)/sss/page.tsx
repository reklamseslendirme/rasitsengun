import type { Metadata } from "next";
import { StructuredData } from "@/components/seo/structured-data";
import { FAQAccordion } from "@/components/public/faq-accordion";
import { PageShell } from "@/components/public/page-shell";
import { getPublicFaqs, getSeoMetadata } from "@/lib/content/public-content";
import { faqJsonLd } from "@/lib/seo/json-ld";

export function generateMetadata(): Promise<Metadata> {
  return getSeoMetadata("/sss", {
    title: "Sıkça Sorulan Sorular",
    description: "Platform, ön görüşme, belge yükleme ve AI asistan hakkında sıkça sorulan sorular."
  });
}

export default async function FAQPage() {
  const faqs = await getPublicFaqs();

  return (
    <PageShell
      eyebrow="SSS"
      title="Sıkça sorulan sorular"
      description="Yanıtlar genel bilgilendirme niteliğindedir."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "SSS", path: "/sss" }
      ]}
    >
      <StructuredData data={faqJsonLd(faqs)} />
      <FAQAccordion items={faqs} />
    </PageShell>
  );
}
