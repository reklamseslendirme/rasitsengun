import type { Metadata } from "next";
import { CalculatorHighlights } from "@/components/public/calculator-highlights";
import { PageShell } from "@/components/public/page-shell";
import { createMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = createMetadata({
  title: "Hesaplama Araçları",
  description: "Hukuki süreçlere ilişkin yaklaşık ve bilgilendirici hesaplama araçları.",
  path: "/hesaplama-araclari"
});

export default function CalculatorsPage() {
  return (
    <PageShell
      eyebrow="Araçlar"
      title="Hesaplama araçları"
      description="Araçlar yaklaşık ön bilgilendirme sağlar; somut dosya için avukat incelemesi gerekir."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hesaplama Araçları", path: "/hesaplama-araclari" }
      ]}
    >
      <CalculatorHighlights limit={8} />
    </PageShell>
  );
}
