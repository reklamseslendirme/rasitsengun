import { clientUploadDocumentAction } from "@/app/actions/admin-crm-actions";
import { requireClientSession } from "@/lib/auth/client-guard";
import { db } from "@/lib/db/prisma";
import { DataTable } from "@/components/admin/data-table";
import { Feedback, Field, FormCard, SearchQuery, bytes, formatDate } from "@/components/admin/crm-ui";
import { ClientHeader } from "@/components/client/client-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { uploadStorageWarning } from "@/lib/storage/production-guard";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function ClientDocumentsPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await requireClientSession("/panel/belgelerim");
  const [documents, cases] = await Promise.all([
    db.document.findMany({ where: { clientId: session.sub, isActive: true }, orderBy: { uploadedAt: "desc" } }),
    db.clientCase.findMany({ where: { clientId: session.sub, isActive: true }, orderBy: { createdAt: "desc" } })
  ]);
  const storageWarning = uploadStorageWarning();

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-8">
        <h1 className="text-2xl font-semibold">Belgelerim</h1>
        <Feedback query={query} />
        {storageWarning ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {storageWarning}
          </div>
        ) : null}
        <FormCard title="Belge yükle" description="Yalnızca gerekli belgeleri yükleyin.">
          <form action={clientUploadDocumentAction} className="grid gap-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Belge türü"><Input name="documentType" required /></Field>
              <Field label="Dosya"><Input name="file" type="file" required /></Field>
              <Field label="İlgili dosya">
                <Select name="caseId" defaultValue="">
                  <option value="">Genel belge</option>
                  {cases.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Not"><Textarea name="note" /></Field>
            <ConsentCheckbox name="kvkkConsent">KVKK aydınlatmasını okudum.</ConsentCheckbox>
            <ConsentCheckbox name="specialCategoryConsent">Özel nitelikli veri içerebileceğini bilerek yüklemeyi onaylıyorum.</ConsentCheckbox>
            <Button type="submit">Belge yükle</Button>
          </form>
        </FormCard>
        <DataTable
          columns={["Belge", "Tür", "Boyut", "Tarih", "Link"]}
          rows={documents.map((document) => [
            document.fileName,
            document.documentType,
            bytes(document.size),
            formatDate(document.uploadedAt),
            <a key={document.id} href={`/api/documents/${document.id}/download`} className="text-primary underline">Aç</a>
          ])}
        />
      </section>
    </main>
  );
}
