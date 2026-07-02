import type { Metadata } from "next";
import { PageShell } from "@/components/public/page-shell";
import { createMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = createMetadata({
  title: "Çerez Politikası",
  description: "Çerez kullanımı hakkında bilgilendirme.",
  path: "/cerez-politikasi"
});

export default function CookiePolicyPage() {
  return (
    <PageShell
      eyebrow="Politika"
      title="Çerez politikası"
      description="Platform, güvenli oturum ve temel işlevsellik için gerekli çerezleri kullanabilir."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Çerez Politikası", path: "/cerez-politikasi" }
      ]}
    >
      <article className="max-w-3xl space-y-5 text-base leading-8 text-muted-foreground">
        <p>
          Platform, güvenli oturum, form güvenliği ve temel işlevsellik için zorunlu çerezler kullanabilir. Analitik veya
          pazarlama amaçlı çerezler devreye alınırsa ayrıca bilgilendirme ve tercih yönetimi sağlanmalıdır.
        </p>
      </article>
    </PageShell>
  );
}
