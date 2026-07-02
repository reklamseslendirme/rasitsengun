import type { Metadata } from "next";
import { PageShell } from "@/components/public/page-shell";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { createMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = createMetadata({
  title: "Kullanım Şartları",
  description: "Platform kullanımına ilişkin bilgilendirme.",
  path: "/kullanim-sartlari"
});

export default function TermsPage() {
  return (
    <PageShell
      eyebrow="Şartlar"
      title="Kullanım şartları"
      description="Platform üzerindeki formlar, içerikler ve AI asistan çıktıları genel bilgilendirme ve ön hazırlık amacı taşır."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Kullanım Şartları", path: "/kullanim-sartlari" }
      ]}
    >
      <article className="max-w-3xl space-y-5 text-base leading-8 text-muted-foreground">
        <LegalDisclaimer />
        <p>
          Platform üzerinden gönderilen formlar, mesajlar ve AI asistan çıktıları avukat-müvekkil ilişkisini kendiliğinden
          kurmaz. Dosyanın kabulü ve temsil ilişkisi ayrıca değerlendirilir.
        </p>
      </article>
    </PageShell>
  );
}
