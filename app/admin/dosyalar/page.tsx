import Link from "next/link";
import { redirect } from "next/navigation";
import { CaseStatus, type Prisma } from "@prisma/client";
import { archiveCaseAction, upsertCaseAdminAction } from "@/app/actions/admin-crm-actions";
import { upsertInternalNoteAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, dateInputValue, formatDate, formatDateTime, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type CaseWithRelations = Prisma.ClientCaseGetPayload<{
  include: {
    client: true;
    assignedLawyer: true;
    documents: true;
    tasks: { include: { assignedUser: true } };
    internalNotes: { include: { author: true } };
    hearings: true;
    timelineEvents: { include: { actor: true } };
  };
}>;

export default async function CasesAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const where = session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {};
  const [cases, clients, lawyers, leads] = await Promise.all([
    db.clientCase.findMany({
      where,
      include: {
        client: true,
        assignedLawyer: true,
        documents: { orderBy: { uploadedAt: "desc" } },
        tasks: { include: { assignedUser: true }, orderBy: [{ status: "asc" }, { dueDate: "asc" }] },
        internalNotes: { include: { author: true }, orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }] },
        hearings: { orderBy: { hearingDate: "asc" } },
        timelineEvents: { include: { actor: true }, orderBy: { occurredAt: "desc" } }
      },
      orderBy: { createdAt: "desc" },
      take: 100
    }),
    db.user.findMany({
      where: session.role === "LAWYER" ? { role: "CLIENT", clientCases: { some: { assignedLawyerId: session.sub } } } : { role: "CLIENT" },
      orderBy: { name: "asc" },
      take: 200
    }),
    db.user.findMany({ where: session.role === "LAWYER" ? { id: session.sub } : { role: { in: ["SUPER_ADMIN", "ADMIN", "LAWYER"] }, isActive: true }, orderBy: { name: "asc" } }),
    db.lead.findMany({ where: session.role === "LAWYER" ? { assignedUserId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 })
  ]);
  const detailId = queryValue(query, "detail");
  const editing = cases.find((item) => item.id === detailId);

  return (
    <div className="space-y-6">
      <PageHeader title="Dosyalar" description="Müvekkil dosyaları, sorumlu avukat, mahkeme, aktivite ve görev bilgileri." />
      <Feedback query={query} />
      <FormCard title={editing ? "Dosyayı düzenle" : "Yeni dosya"} description="Dosya müvekkile bağlanmak zorundadır.">
        <CaseForm item={editing} clients={clients} lawyers={lawyers} leads={leads} />
      </FormCard>
      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <FormCard title="Dosya listesi" description={`${cases.length} dosya listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Dosya</Th>
                <Th>Müvekkil</Th>
                <Th>Durum</Th>
                <Th>Duruşma</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {cases.length ? cases.map((item) => (
                <tr key={item.id}>
                  <Td>
                    <div className="font-medium">{item.title}</div>
                    <div className="text-xs text-muted-foreground">{item.caseNumber ?? item.category}</div>
                  </Td>
                  <Td>{item.client.name ?? item.client.email}</Td>
                  <Td><StatusPill tone={item.isActive ? "default" : "muted"}>{caseStatusLabel(item.status)}</StatusPill></Td>
                  <Td>{formatDate(item.nextHearingDate)}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      <Link href={`/admin/dosyalar?detail=${item.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Detay</Link>
                      <form action={archiveCaseAction}>
                        <input type="hidden" name="id" value={item.id} />
                        <Button type="submit" variant="outline" size="sm">Kapat</Button>
                      </form>
                    </div>
                  </Td>
                </tr>
              )) : <EmptyRow colSpan={5} />}
            </tbody>
          </ResponsiveTable>
        </FormCard>
        <CaseDetail item={editing} />
      </div>
    </div>
  );
}

function CaseDetail({ item }: { item?: CaseWithRelations }) {
  if (!item) {
    return (
      <FormCard title="Dosya detay" description="Detay için dosya seçin.">
        <p className="text-sm text-muted-foreground">Kayıt seçilmedi.</p>
      </FormCard>
    );
  }

  return (
    <div className="space-y-6">
      <FormCard title="Dosya detay" description={`${item.title} aktivite özeti`}>
        <div className="space-y-4 text-sm">
          <p><strong>Mahkeme:</strong> {item.courtName ?? "-"}</p>
          <p><strong>Karşı taraf:</strong> {item.opposingParty ?? "-"}</p>
          <p><strong>Sorumlu:</strong> {item.assignedLawyer?.name ?? "-"}</p>
          <p><strong>Açıklama:</strong> {item.description}</p>
          <p><strong>Notlar:</strong> {item.notes ?? "-"}</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/admin/gorevler?caseId=${item.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Görevler</Link>
            <Link href={`/admin/durusmalar?caseId=${item.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Duruşmalar</Link>
            <Link href={`/admin/notlar?caseId=${item.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Notlar</Link>
          </div>
        </div>
      </FormCard>

      <FormCard title="İç not ekle" description="Bu dosyaya ekip içi not ekleyin.">
        <form action={upsertInternalNoteAction} className="grid gap-3">
          <input type="hidden" name="returnPath" value={`/admin/dosyalar?detail=${item.id}`} />
          <input type="hidden" name="entityType" value="case" />
          <input type="hidden" name="entityId" value={item.id} />
          <input type="hidden" name="caseId" value={item.id} />
          <Field label="İç not">
            <Textarea name="content" required />
          </Field>
          <CheckboxField name="isPinned" label="Sabit not" defaultChecked={false} />
          <SubmitButton>Not ekle</SubmitButton>
        </form>
      </FormCard>

      <FormCard title="Aktivite timeline" description="Dosya geçmişindeki önemli olaylar.">
        <div className="grid gap-2 text-sm">
          {item.timelineEvents.length ? item.timelineEvents.map((event) => (
            <div key={event.id} className="rounded-md border p-3">
              <p className="font-medium">{event.title}</p>
              <p className="text-muted-foreground">{event.description ?? event.eventType}</p>
              <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(event.occurredAt)} · {event.actor?.name ?? event.actor?.email ?? "-"}</p>
            </div>
          )) : <p className="text-muted-foreground">Timeline kaydı yok.</p>}
        </div>
      </FormCard>

      <div className="grid gap-6 xl:grid-cols-2">
        <FormCard title="İç notlar" description={`${item.internalNotes.length} not`}>
          <div className="grid gap-2 text-sm">
            {item.internalNotes.length ? item.internalNotes.map((note) => (
              <div key={note.id} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{note.author?.name ?? note.author?.email ?? "Sistem"}</p>
                  {note.isPinned ? <StatusPill tone="warning">Sabit</StatusPill> : null}
                </div>
                <p className="mt-2 text-muted-foreground">{note.content}</p>
                <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(note.createdAt)}</p>
              </div>
            )) : <p className="text-muted-foreground">İç not yok.</p>}
          </div>
        </FormCard>

        <FormCard title="Görevler" description={`${item.tasks.length} görev`}>
          <div className="grid gap-2 text-sm">
            {item.tasks.length ? item.tasks.map((task) => (
              <div key={task.id} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{task.title}</p>
                  <StatusPill tone={task.status === "open" ? "warning" : task.status === "cancelled" ? "danger" : "default"}>{taskStatusLabel(task.status)}</StatusPill>
                </div>
                <p className="text-muted-foreground">{task.assignedUser?.name ?? task.assignedUser?.email ?? "Atanmadı"} · {formatDate(task.dueDate)}</p>
              </div>
            )) : <p className="text-muted-foreground">Görev yok.</p>}
          </div>
        </FormCard>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <FormCard title="Duruşmalar" description={`${item.hearings.length} kayıt`}>
          <div className="grid gap-2 text-sm">
            {item.hearings.length ? item.hearings.map((hearing) => (
              <div key={hearing.id} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{hearing.title}</p>
                  <StatusPill tone={hearing.status === "scheduled" ? "warning" : hearing.status === "cancelled" ? "danger" : "default"}>{hearing.status}</StatusPill>
                </div>
                <p className="text-muted-foreground">{hearing.courtName ?? "-"} · {formatDate(hearing.hearingDate)} {hearing.hearingTime ?? ""}</p>
              </div>
            )) : <p className="text-muted-foreground">Duruşma yok.</p>}
          </div>
        </FormCard>

        <FormCard title="Belgeler" description={`${item.documents.length} belge`}>
          <div className="grid gap-2 text-sm">
            {item.documents.length ? item.documents.map((document) => (
              <a key={document.id} href={`/api/documents/${document.id}/download`} className="rounded-md border p-3 text-primary underline">
                {document.fileName} · {document.documentType}
              </a>
            )) : <p className="text-muted-foreground">Belge yok.</p>}
          </div>
        </FormCard>
      </div>
    </div>
  );
}

function CaseForm({ item, clients, lawyers, leads }: { item?: CaseWithRelations; clients: Array<{ id: string; name: string | null; email: string }>; lawyers: Array<{ id: string; name: string | null; email: string }>; leads: Array<{ id: string; fullName: string; category: string }> }) {
  return (
    <form action={upsertCaseAdminAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Müvekkil">
          <Select name="clientId" defaultValue={item?.clientId ?? ""} required>
            <option value="">Seçiniz</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name ?? client.email}</option>)}
          </Select>
        </Field>
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title ?? ""} required />
        </Field>
        <Field label="Kategori">
          <Input name="category" defaultValue={item?.category ?? ""} required />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Durum">
          <Select name="status" defaultValue={item?.status ?? CaseStatus.INTAKE}>
            {Object.values(CaseStatus).map((status) => <option key={status} value={status}>{caseStatusLabel(status)}</option>)}
          </Select>
        </Field>
        <Field label="Sorumlu avukat">
          <Select name="assignedLawyerId" defaultValue={item?.assignedLawyerId ?? ""}>
            <option value="">Atanmadı</option>
            {lawyers.map((user) => <option key={user.id} value={user.id}>{user.name ?? user.email}</option>)}
          </Select>
        </Field>
        <Field label="Mahkeme adı">
          <Input name="courtName" defaultValue={item?.courtName ?? ""} />
        </Field>
        <Field label="Dosya numarası">
          <Input name="caseNumber" defaultValue={item?.caseNumber ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Lead">
          <Select name="leadId" defaultValue={item?.leadId ?? ""}>
            <option value="">Bağlı değil</option>
            {leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.fullName} · {lead.category}</option>)}
          </Select>
        </Field>
        <Field label="Karşı taraf">
          <Input name="opposingParty" defaultValue={item?.opposingParty ?? ""} />
        </Field>
        <Field label="Duruşma tarihi">
          <Input name="nextHearingDate" type="date" defaultValue={dateInputValue(item?.nextHearingDate)} />
        </Field>
      </div>
      <Field label="Açıklama">
        <Textarea name="description" defaultValue={item?.description ?? ""} required />
      </Field>
      <Field label="Notlar">
        <Textarea name="notes" defaultValue={item?.notes ?? ""} />
      </Field>
      <CheckboxField name="isActive" label="Dosya aktif" defaultChecked={item?.isActive ?? true} />
      <SubmitButton>{item ? "Dosyayı güncelle" : "Dosya oluştur"}</SubmitButton>
    </form>
  );
}

function caseStatusLabel(value: string) {
  const labels: Record<string, string> = {
    INTAKE: "Intake",
    EVALUATION: "Değerlendirme",
    ACTIVE: "Aktif",
    WAITING_DOCUMENTS: "Belge bekleniyor",
    COURT_PROCESS: "Yargı süreci",
    CLOSED: "Kapalı"
  };
  return labels[value] ?? value;
}

function taskStatusLabel(value: string) {
  const labels: Record<string, string> = {
    open: "Açık",
    in_progress: "Devam ediyor",
    done: "Tamamlandı",
    cancelled: "İptal"
  };
  return labels[value] ?? value;
}
