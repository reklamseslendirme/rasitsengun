import type { Metadata } from "next";
import { DocumentUploadForm } from "@/components/forms/document-upload-form";
import { PageShell } from "@/components/public/page-shell";
import { StatusMessage } from "@/components/public/status-message";
import { createMetadata } from "@/lib/seo/metadata";
import { uploadStorageWarning } from "@/lib/storage/production-guard";

type PageProps = {
  searchParams?: Promise<{ success?: string; error?: string }>;
};

export const metadata: Metadata = createMetadata({
  title: "Belge Yükleme",
  description: "Ön değerlendirme için gerekli belgeleri KVKK onayıyla paylaşın.",
  path: "/belge-yukle",
  noIndex: true
});

export default async function UploadPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const storageWarning = uploadStorageWarning();

  return (
    <PageShell
      eyebrow="Belgeler"
      title="Belge yükleme başlangıcı"
      description="Yalnızca gerekli belgeleri yükleyiniz. Özel nitelikli veri içerebilecek belgeler için açık rıza akışı bulunur."
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Belge Yükle", path: "/belge-yukle" }
      ]}
    >
      <div className="max-w-3xl space-y-5">
        <StatusMessage success={params?.success ? "Belgeniz kaydedildi." : undefined} error={params?.error} />
        {storageWarning ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {storageWarning}
          </div>
        ) : null}
        <DocumentUploadForm />
      </div>
    </PageShell>
  );
}
