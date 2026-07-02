import type { Metadata } from "next";
import { AppointmentForm } from "@/components/forms/appointment-form";
import { PageShell } from "@/components/public/page-shell";
import { StatusMessage } from "@/components/public/status-message";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getPublicSiteSettings, getSeoMetadata } from "@/lib/content/public-content";

type PageProps = {
  searchParams?: Promise<{ success?: string; error?: string; sourcePath?: string; calculatorSlug?: string; calculationResultId?: string }>;
};

export function generateMetadata(): Promise<Metadata> {
  return getSeoMetadata("/randevu", {
    title: "Randevu Talebi",
    description: "Online, telefon veya ofis görüşmesi için randevu talebi oluşturun."
  });
}

export default async function AppointmentPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const settings = await getPublicSiteSettings();

  return (
    <PageShell
      eyebrow="Randevu"
      title="Randevu talebi"
      description="Talebiniz bekleyen randevu olarak panele düşer."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Randevu", path: "/randevu" }
      ]}
    >
      <div className="max-w-4xl space-y-5">
        <StatusMessage success={params?.success ? "Randevu talebiniz alındı." : undefined} error={params?.error} />
        {settings.appointmentEnabled ? (
          <AppointmentForm sourcePath={params?.sourcePath} calculatorSlug={params?.calculatorSlug} calculationResultId={params?.calculationResultId} />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Randevu talebi şu anda kapalıdır</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-6 text-muted-foreground">
                Randevu kabul durumu site ayarlarından pasife alınmış. Lütfen iletişim bilgileri üzerinden ofise ulaşın.
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </PageShell>
  );
}
