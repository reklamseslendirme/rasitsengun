import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/public/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getPublicGlossaryTerms, getSeoMetadata } from "@/lib/content/public-content";

export function generateMetadata(): Promise<Metadata> {
  return getSeoMetadata("/hukuk-sozlugu", {
    title: "Hukuk Sözlüğü",
    description: "Temel hukuki kavramlar için kısa ve genel açıklamalar."
  });
}

export default async function GlossaryPage() {
  const glossary = await getPublicGlossaryTerms();

  return (
    <PageShell
      eyebrow="Sözlük"
      title="Hukuk sözlüğü"
      description="Kavram açıklamaları genel niteliktedir ve hukuki görüş yerine geçmez."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hukuk Sözlüğü", path: "/hukuk-sozlugu" }
      ]}
    >
      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Kavram listesi</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {glossary.map((term) => (
            <Card key={term.slug}>
              <CardHeader>
                <CardTitle>{term.term}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-4 text-sm leading-6 text-muted-foreground">{term.definition}</p>
                <Link href={`/hukuk-sozlugu/${term.slug}`} className="text-sm font-medium text-primary underline">
                  Detay
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </PageShell>
  );
}
