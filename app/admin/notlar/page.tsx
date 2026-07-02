import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { upsertInternalNoteAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDate, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type NoteWithRelations = Prisma.InternalNoteGetPayload<{
  include: {
    author: true;
    clientCase: true;
    lead: true;
    appointment: true;
    client: true;
  };
}>;

export default async function NotesAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const where =
    session.role === "LAWYER"
      ? {
          OR: [
            { authorId: session.sub },
            { clientCase: { assignedLawyerId: session.sub } },
            { lead: { assignedUserId: session.sub } },
            { appointment: { assignedLawyerId: session.sub } }
          ]
        }
      : {};

  const [notes, cases, leads, appointments, clients] = await Promise.all([
    db.internalNote.findMany({
      where,
      include: { author: true, clientCase: true, lead: true, appointment: true, client: true },
      orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
      take: 150
    }),
    db.clientCase.findMany({ where: session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 }),
    db.lead.findMany({ where: session.role === "LAWYER" ? { assignedUserId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 }),
    db.appointment.findMany({ where: session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {}, orderBy: { preferredDate: "desc" }, take: 200 }),
    db.user.findMany({ where: { role: "CLIENT" }, orderBy: { name: "asc" }, take: 200 })
  ]);

  const editId = queryValue(query, "edit");
  const editing = notes.find((note) => note.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title="Notlar" description="Dosya, lead, randevu ve müvekkil iç notlarını yönetin." />
      <Feedback query={query} />
      <FormCard title={editing ? "Notu düzenle" : "Yeni iç not"} description="Notlar yalnızca admin ve yetkili ekip tarafından görülür.">
        <NoteForm item={editing} cases={cases} leads={leads} appointments={appointments} clients={clients} />
      </FormCard>
      <FormCard title="Not listesi" description={`${notes.length} not listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Not</Th>
              <Th>İlişki</Th>
              <Th>Yazar</Th>
              <Th>Durum</Th>
              <Th>Tarih</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {notes.length ? (
              notes.map((note) => (
                <tr key={note.id}>
                  <Td>
                    <div className="line-clamp-3">{note.content}</div>
                  </Td>
                  <Td>{relationLabel(note)}</Td>
                  <Td>{note.author?.name ?? note.author?.email ?? "-"}</Td>
                  <Td>{note.isPinned ? <StatusPill tone="warning">Sabit</StatusPill> : <StatusPill tone="muted">Normal</StatusPill>}</Td>
                  <Td>{formatDate(note.createdAt)}</Td>
                  <Td>
                    <Link href={`/admin/notlar?edit=${note.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                  </Td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={6} />
            )}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function NoteForm({
  item,
  cases,
  leads,
  appointments,
  clients
}: {
  item?: NoteWithRelations;
  cases: Array<{ id: string; title: string }>;
  leads: Array<{ id: string; fullName: string; category: string }>;
  appointments: Array<{ id: string; fullName: string; preferredDate: Date }>;
  clients: Array<{ id: string; name: string | null; email: string }>;
}) {
  return (
    <form action={upsertInternalNoteAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/notlar?edit=${item.id}` : "/admin/notlar"} />
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Dosya">
          <Select name="caseId" defaultValue={item?.caseId ?? ""}>
            <option value="">Bağlı değil</option>
            {cases.map((clientCase) => <option key={clientCase.id} value={clientCase.id}>{clientCase.title}</option>)}
          </Select>
        </Field>
        <Field label="Lead">
          <Select name="leadId" defaultValue={item?.leadId ?? ""}>
            <option value="">Bağlı değil</option>
            {leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.fullName} · {lead.category}</option>)}
          </Select>
        </Field>
        <Field label="Randevu">
          <Select name="appointmentId" defaultValue={item?.appointmentId ?? ""}>
            <option value="">Bağlı değil</option>
            {appointments.map((appointment) => <option key={appointment.id} value={appointment.id}>{appointment.fullName} · {formatDate(appointment.preferredDate)}</option>)}
          </Select>
        </Field>
        <Field label="Müvekkil">
          <Select name="clientId" defaultValue={item?.clientId ?? ""}>
            <option value="">Bağlı değil</option>
            {clients.map((client) => <option key={client.id} value={client.id}>{client.name ?? client.email}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Varlık türü">
          <Input name="entityType" defaultValue={item?.entityType ?? ""} placeholder="Örn. case" />
        </Field>
        <Field label="Varlık ID">
          <Input name="entityId" defaultValue={item?.entityId ?? ""} />
        </Field>
      </div>
      <Field label="İç not">
        <Textarea name="content" defaultValue={item?.content ?? ""} required />
      </Field>
      <CheckboxField name="isPinned" label="Sabit not" defaultChecked={item?.isPinned ?? false} />
      <SubmitButton>{item ? "Notu güncelle" : "Not ekle"}</SubmitButton>
    </form>
  );
}

function relationLabel(note: NoteWithRelations) {
  if (note.clientCase) return `Dosya: ${note.clientCase.title}`;
  if (note.lead) return `Lead: ${note.lead.fullName}`;
  if (note.appointment) return `Randevu: ${note.appointment.fullName}`;
  if (note.client) return `Müvekkil: ${note.client.name ?? note.client.email}`;
  return `${note.entityType}: ${note.entityId}`;
}
