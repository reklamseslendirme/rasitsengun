import type { Metadata } from "next";
import { after } from "next/server";
import { notFound } from "next/navigation";
import { CalculatorForm } from "@/components/forms/calculator-form";
import { PageShell } from "@/components/public/page-shell";
import { StructuredData } from "@/components/seo/structured-data";
import { getPublicCalculatorTool, getPublicCalculatorTools } from "@/lib/content/public-content";
import { getCalculatorDefinition } from "@/lib/calculators/registry";
import { faqJsonLd, softwareApplicationJsonLd } from "@/lib/seo/json-ld";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { createMetadata } from "@/lib/seo/metadata";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export const dynamic = "force-dynamic";

export async function generateStaticParams() {
  const calculators = await getPublicCalculatorTools();
  return calculators.map((calculator) => ({ slug: calculator.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const calculator = await getPublicCalculatorTool(slug);
  if (!calculator) return {};

  return createMetadata({
    title: calculator.seoTitle,
    description: calculator.seoDescription,
    path: `/hesaplama-araclari/${calculator.slug}`
  });
}

export default async function CalculatorPage({ params }: PageProps) {
  const { slug } = await params;
  const calculator = await getPublicCalculatorTool(slug);
  if (!calculator) notFound();
  const definition = getCalculatorDefinition(slug);
  const fields = definition?.fields ?? [];
  const faq = definition?.faq ?? [
    {
      question: `${calculator.title} kesin sonuç verir mi?`,
      answer: "Hayır. Hesaplama yaklaşık ve bilgilendirme amaçlıdır; kesin değerlendirme için somut olay ve belgeler incelenmelidir."
    }
  ];

  after(async () => {
    await trackConversionEvent({
      stage: "calculator_view",
      sourcePath: `/hesaplama-araclari/${calculator.slug}`,
      entityType: "CalculatorTool",
      entityId: calculator.slug,
      metadata: { calculatorSlug: calculator.slug, formulaVersion: calculator.formulaVersion }
    });
  });

  return (
    <PageShell
      eyebrow="Hesaplama aracı"
      title={calculator.title}
      description={calculator.description}
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hesaplama Araçları", path: "/hesaplama-araclari" },
        { name: calculator.title, path: `/hesaplama-araclari/${calculator.slug}` }
      ]}
    >
      <StructuredData data={softwareApplicationJsonLd({
        name: calculator.title,
        description: calculator.description,
        path: `/hesaplama-araclari/${calculator.slug}`,
        category: calculator.category
      })} />
      <StructuredData data={faqJsonLd(faq)} />
      <div className="space-y-8">
        <CalculatorForm calculator={calculator} fields={fields} />
        <section className="rounded-lg border bg-white p-5">
          <h2 className="text-xl font-semibold">Sık sorulan sorular</h2>
          <div className="mt-4 grid gap-3">
            {faq.map((item) => (
              <details key={item.question} className="rounded-md border p-4">
                <summary className="cursor-pointer font-medium">{item.question}</summary>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
    </PageShell>
  );
}
