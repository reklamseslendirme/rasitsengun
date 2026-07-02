import type { Metadata } from "next";
import Link from "next/link";
import { ContactForm } from "@/components/forms/contact-form";
import { PageShell } from "@/components/public/page-shell";
import { StatusMessage } from "@/components/public/status-message";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createMetadata } from "@/lib/seo/metadata";
import { siteConfig } from "@/config/site";

type PageProps = {
  searchParams?: Promise<{ success?: string; error?: string }>;
};

export const metadata: Metadata = createMetadata({
  title: "İletişim",
  description: "Av. Raşit ŞENGÜN iletişim bilgileri, ofis adresi ve mesaj formu.",
  path: "/iletisim"
});

export default async function ContactPage({ searchParams }: PageProps) {
  const params = await searchParams;

  return (
    <PageShell
      eyebrow="İletişim"
      title="İletişim"
      description="Ön görüşme, randevu ve hukuki süreçlere ilişkin bilgilendirme talepleriniz için aşağıdaki iletişim kanallarını kullanabilirsiniz."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "İletişim", path: "/iletisim" }
      ]}
    >
      <section className="space-y-4">
        <h2 className="text-2xl font-semibold">İletişim bilgileri ve mesaj formu</h2>
        <div className="grid gap-8 lg:grid-cols-[0.45fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Ofis bilgileri</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm leading-6 text-muted-foreground">
              <p>Telefon: <Link href="tel:+905326692091" className="font-medium text-primary underline">{siteConfig.phone}</Link></p>
              <p>E-posta: <Link href={`mailto:${siteConfig.email}`} className="font-medium text-primary underline">{siteConfig.email}</Link></p>
              <p>Adres: {siteConfig.address}</p>
              <p>Baro: {siteConfig.barAssociation}</p>
              <p>{siteConfig.serviceAreaText}</p>
            </CardContent>
          </Card>
          <div className="space-y-5">
            <StatusMessage success={params?.success ? "Mesajınız alındı." : undefined} error={params?.error} />
            <ContactForm />
          </div>
        </div>
      </section>
    </PageShell>
  );
}
