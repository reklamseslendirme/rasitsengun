import type { Metadata } from "next";
import { LeadForm } from "@/components/forms/lead-form";
import { PageShell } from "@/components/public/page-shell";
import { StatusMessage } from "@/components/public/status-message";
import { createMetadata } from "@/lib/seo/metadata";

type PageProps = {
  searchParams?: Promise<{ success?: string; error?: string; category?: string; sourcePath?: string; citySlug?: string; serviceSlug?: string; calculatorSlug?: string; calculationResultId?: string }>;
};

export const metadata: Metadata = createMetadata({
  title: "Ön Görüşme Formu",
  description: "Hukuki süreçler için ön görüşme talebi oluşturun.",
  path: "/on-gorusme"
});

export default async function IntakePage({ searchParams }: PageProps) {
  const params = await searchParams;

  return (
    <PageShell
      eyebrow="Ön görüşme"
      title="Ön görüşme formu"
      description="Bilgileriniz admin panelinde lead olarak kayıt altına alınır."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Ön Görüşme", path: "/on-gorusme" }
      ]}
    >
      <div className="max-w-4xl space-y-5">
        <StatusMessage success={params?.success ? "Ön görüşme talebiniz alındı." : undefined} error={params?.error} />
        <LeadForm
          defaultCategory={params?.category}
          sourcePath={params?.sourcePath}
          citySlug={params?.citySlug}
          serviceSlug={params?.serviceSlug}
          calculatorSlug={params?.calculatorSlug}
          calculationResultId={params?.calculationResultId}
        />
      </div>
    </PageShell>
  );
}
