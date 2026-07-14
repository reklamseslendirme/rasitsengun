import Link from "next/link";
import { redirect } from "next/navigation";
import { archiveDocumentAction, updateDocumentAdminAction } from "@/app/actions/admin-crm-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, bytes, formatDate, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function DocumentsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");
  const scopedDocumentWhere =
    session.role === "LAWYER"
      ? {
          OR: [
            { clientCase: { is: { assignedLawyerId: session.sub } } },
            { lead: { is: { assignedUserId: session.sub } } }
          ]
        }
      : {};
  const documents = await db.document.findMany({
    where: scopedDocumentWhere,
    include: { lead: true, client: true, clientCase: true, analyses: { orderBy: { createdAt: "desc" } } },
    orderBy: { uploadedAt: "desc" },
    take: 120
  });
  const [clients, leads, cases] = await Promise.all([
    db.user.findMany({
      where: session.role === "LAWYER" ? { role: "CLIENT", clientCases: { some: { assignedLawyerId: session.sub } } } : { role: "CLIENT" },
      orderBy: { name: "asc" },
      take: 200
    }),
    db.lead.findMany({ where: session.role === "LAWYER" ? { assignedUserId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 }),
    db.clientCase.findMany({ where: session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {}, include: { client: true }, orderBy: { createdAt: "desc" }, take: 200 })
  ]);
  const detailId = queryValue(query, "detail");
  const editing = documents.find((document) => document.id === detailId);

  return (
    <div className="space-y-6">
      <PageHeader title="Belgeler" description="Yüklenen belgeleri müvekkil, lead ve dosya kayıtlarıyla ilişkilendirin." />
      <Feedback query={query} />
      <div className="grid gap-6 xl:grid-cols-[1fr_0.95fr]">
        <FormCard title="Belge listesi" description={`${documents.length} belge listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Belge</Th>
                <Th>Tür</Th>
                <Th>Bağlantı</Th>
                <Th>Boyut</Th>
                <Th>Durum</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {documents.length ? documents.map((document) => (
                <tr key={document.id}>
                  <Td>
                    <a href={`/api/documents/${document.id}/download`} className="font-medium text-primary underline">{document.fileName}</a>
                    <div className="text-xs text-muted-foreground">{document.mimeType}</div>
                  </Td>
                  <Td>{document.documentType}</Td>
                  <Td>{document.client?.name ?? document.lead?.fullName ?? document.clientCase?.title ?? "-"}</Td>
                  <Td>{bytes(document.size)}</Td>
                  <Td><StatusPill tone={document.isActive ? "default" : "muted"}>{document.isActive ? "Aktif" : "Pasif"}</StatusPill></Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      <Link href={`/admin/belgeler?detail=${document.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Detay</Link>
                      <form action={archiveDocumentAction}>
                        <input type="hidden" name="id" value={document.id} />
                        <Button type="submit" variant="outline" size="sm">Pasife al</Button>
                      </form>
                    </div>
                  </Td>
                </tr>
              )) : <EmptyRow colSpan={6} />}
            </tbody>
          </ResponsiveTable>
        </FormCard>
        <FormCard title={editing ? "Belge detay/düzenleme" : "Belge detay"} description={editing ? "Belge ilişkilerini ve AI özetini düzenleyin." : "Detay için belge seçin."}>
          {editing ? (
            <form action={updateDocumentAdminAction} className="grid gap-4">
              <input type="hidden" name="id" value={editing.id} />
              <div className="rounded-md border p-4 text-sm">
                <p><strong>Dosya adı:</strong> {editing.fileName}</p>
                <p><strong>Dosya tipi:</strong> {editing.mimeType}</p>
                <p><strong>Boyut:</strong> {bytes(editing.size)}</p>
                <p><strong>Yükleme:</strong> {formatDate(editing.uploadedAt)}</p>
                <a href={`/api/documents/${editing.id}/download`} className={buttonVariants({ variant: "outline", size: "sm", className: "mt-3" })}>İndir / aç</a>
              </div>
              <div className="rounded-md border bg-secondary p-4 text-sm">
                <p className="font-medium">Hukuki belge ön analizi</p>
                {editing.analyses.length ? (
                  <div className="mt-3 grid gap-2 text-muted-foreground">
                    {editing.analyses.map((analysis) => (
                      <div key={analysis.id} className="rounded-md border bg-white p-3">
                        <p><strong>Belge türü:</strong> {analysis.documentKind ?? "-"}</p>
                        <p><strong>Olası dava türü:</strong> {analysis.possibleCaseType ?? "-"}</p>
                        <p><strong>Tarih:</strong> {formatDate(analysis.extractedDate)}</p>
                        <p><strong>Güven:</strong> %{analysis.confidence}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-muted-foreground">Analiz kaydı yok. Yeni yüklemelerde mock analiz otomatik oluşur.</p>
                )}
              </div>
              <Field label="Belge türü">
                <Input name="documentType" defaultValue={editing.documentType} required />
              </Field>
              <Field label="Müvekkil">
                <Select name="clientId" defaultValue={editing.clientId ?? ""}>
                  <option value="">Bağlı değil</option>
                  {clients.map((client) => <option key={client.id} value={client.id}>{client.name ?? client.email}</option>)}
                </Select>
              </Field>
              <Field label="Lead">
                <Select name="leadId" defaultValue={editing.leadId ?? ""}>
                  <option value="">Bağlı değil</option>
                  {leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.fullName} · {lead.category}</option>)}
                </Select>
              </Field>
              <Field label="Dosya">
                <Select name="caseId" defaultValue={editing.caseId ?? ""}>
                  <option value="">Bağlı değil</option>
                  {cases.map((clientCase) => <option key={clientCase.id} value={clientCase.id}>{clientCase.title} · {clientCase.client.name ?? clientCase.client.email}</option>)}
                </Select>
              </Field>
              <Field label="AI özet">
                <Textarea name="aiExtractedSummary" defaultValue={editing.aiExtractedSummary ?? ""} />
              </Field>
              <Field label="Not">
                <Textarea name="notes" defaultValue={editing.notes ?? ""} />
              </Field>
              <CheckboxField name="isActive" label="Belge aktif" defaultChecked={editing.isActive} />
              <SubmitButton>Belgeyi güncelle</SubmitButton>
            </form>
          ) : <p className="text-sm text-muted-foreground">Kayıt seçilmedi.</p>}
        </FormCard>
      </div>
    </div>
  );
}
