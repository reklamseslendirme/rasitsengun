import type { Metadata } from "next";
import { PageShell } from "@/components/public/page-shell";
import { createMetadata } from "@/lib/seo/metadata";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = createMetadata({
  title: "KVKK Aydınlatma Metni",
  description: "Kişisel verilerin işlenmesine ilişkin bilgilendirme.",
  path: "/kvkk"
});

export default function KvkkPage() {
  return (
    <PageShell
      eyebrow="KVKK"
      title="KVKK aydınlatma metni"
      description={`${siteConfig.shortName} hukuk platformu üzerinden iletilen kişisel verilerin işlenmesine ilişkin temel bilgilendirme.`}
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "KVKK", path: "/kvkk" }
      ]}
    >
      <article className="max-w-3xl space-y-5 text-base leading-8 text-muted-foreground">
        <p>
          Ön görüşme, randevu, iletişim ve belge yükleme süreçlerinde paylaşılan kişisel veriler yalnızca ilgili talebin
          değerlendirilmesi, kayıt altına alınması ve gerekli iletişimin kurulması amacıyla işlenir.
        </p>
        <p>
          Özel nitelikli veri içerebilecek belgeler yalnızca kullanıcının açık rızasıyla ve gerekli olduğu ölçüde alınmalıdır.
          Gereksiz belge paylaşılmaması önerilir.
        </p>
        <p>Veri sahibi haklarına ilişkin talepler {siteConfig.email} adresi üzerinden iletilebilir.</p>
      </article>
    </PageShell>
  );
}
