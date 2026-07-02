import type { Metadata } from "next";
import { ArticleList } from "@/components/public/article-list";
import { PageShell } from "@/components/public/page-shell";
import { getSeoMetadata } from "@/lib/content/public-content";

export function generateMetadata(): Promise<Metadata> {
  return getSeoMetadata("/makaleler", {
    title: "Makaleler",
    description: "Hukuki süreçler hakkında genel bilgilendirme makaleleri."
  });
}

export default function ArticlesPage() {
  return (
    <PageShell
      eyebrow="Makaleler"
      title="Bilgilendirme makaleleri"
      description="İçerikler genel niteliktedir ve somut dosya değerlendirmesinin yerine geçmez."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Makaleler", path: "/makaleler" }
      ]}
    >
      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Makale listesi</h2>
        <ArticleList />
      </section>
    </PageShell>
  );
}
