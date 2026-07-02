import type { Metadata } from "next";
import { AIAssistantForm } from "@/components/forms/ai-assistant-form";
import { PageShell } from "@/components/public/page-shell";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { createMetadata } from "@/lib/seo/metadata";
import { siteConfig } from "@/config/site";

type PageProps = {
  searchParams?: Promise<{ category?: string; sourcePath?: string }>;
};

export const metadata: Metadata = createMetadata({
  title: "AI Asistan",
  description: "Hukuki tavsiye vermeyen, beta aşamasındaki ön görüşme ve dosya hazırlık asistanı.",
  path: "/ai-asistan",
  noIndex: true
});

export default async function AIAssistantPage({ searchParams }: PageProps) {
  const params = await searchParams;

  return (
    <PageShell
      eyebrow="AI asistan"
      title="Ön görüşme asistanı"
      description="Beta aşamasındaki asistan yalnızca ön hazırlık ve dosya özeti oluşturur; hukuki tavsiye vermez."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "AI Asistan", path: "/ai-asistan" }
      ]}
    >
      <div className="grid gap-8 lg:grid-cols-[1fr_0.45fr]">
        <AIAssistantForm defaultCategory={params?.category} sourcePath={params?.sourcePath} />
        <aside className="space-y-4">
          <LegalDisclaimer>{siteConfig.aiDisclaimer}</LegalDisclaimer>
          <div className="rounded-lg border bg-white p-5 text-sm leading-6 text-muted-foreground">
            <p className="font-semibold text-foreground">Hazırlık akışı</p>
            <p className="mt-3">Kategori, olay tarihi, tebligat/dava/icra bilgisi, hedef ve belge durumu sorulur.</p>
            <p className="mt-3">Acil süre riski varsa kullanıcı randevu talebine yönlendirilir.</p>
          </div>
        </aside>
      </div>
    </PageShell>
  );
}
