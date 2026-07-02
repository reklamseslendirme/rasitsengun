import type { Metadata } from "next";
import { PageShell } from "@/components/public/page-shell";
import { ServiceGrid } from "@/components/public/service-grid";
import { getSeoMetadata } from "@/lib/content/public-content";

export function generateMetadata(): Promise<Metadata> {
  return getSeoMetadata("/hizmet-alanlari", {
    title: "Hizmet Alanları",
    description: "Hukuki hizmet alanları hakkında genel bilgilendirme sayfaları."
  });
}

export default function ServicesPage() {
  return (
    <PageShell
      eyebrow="Hizmet alanları"
      title="Hukuki hizmet alanları"
      description="Aşağıdaki başlıklar bilgilendirme amaçlıdır. Somut dosya değerlendirmesi için avukat incelemesi gerekir."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Hizmet Alanları", path: "/hizmet-alanlari" }
      ]}
    >
      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">Hizmet listesi</h2>
        <ServiceGrid />
      </section>
    </PageShell>
  );
}
