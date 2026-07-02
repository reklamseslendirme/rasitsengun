import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { PageShell } from "@/components/public/page-shell";
import { getPublicGlossaryTerm, getPublicGlossaryTerms, getSeoMetadata } from "@/lib/content/public-content";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateStaticParams() {
  const glossary = await getPublicGlossaryTerms();
  return glossary.map((term) => ({ slug: term.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const term = await getPublicGlossaryTerm(slug);
  if (!term) return {};

  return getSeoMetadata(`/hukuk-sozlugu/${term.slug}`, {
    title: term.seoTitle || term.term,
    description: term.seoDescription || term.definition
  });
}

export default async function GlossaryTermPage({ params }: PageProps) {
  const { slug } = await params;
  const term = await getPublicGlossaryTerm(slug);
  if (!term) notFound();

  return (
    <PageShell
      eyebrow="Hukuk sözlüğü"
      title={term.term}
      description={term.definition}
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hukuk Sözlüğü", path: "/hukuk-sozlugu" },
        { name: term.term, path: `/hukuk-sozlugu/${term.slug}` }
      ]}
    >
      <div className="max-w-3xl space-y-5">
        <LegalDisclaimer />
        <p className="text-base leading-8 text-muted-foreground">
          {term.content ||
            `${term.term} kavramı dosyanın türüne ve somut olaya göre farklı sonuçlar doğurabilir. Resmi işlem veya süre riski varsa avukat incelemesi alınmalıdır.`}
        </p>
      </div>
    </PageShell>
  );
}
