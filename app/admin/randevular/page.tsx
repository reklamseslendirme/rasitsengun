import Link from "next/link";
import { redirect } from "next/navigation";
import { AppointmentStatus, AppointmentType, type Prisma } from "@prisma/client";
import { CalendarDays, CheckCircle2, XCircle } from "lucide-react";
import { updateAppointmentStatusAdminAction, upsertAppointmentAdminAction } from "@/app/actions/admin-crm-actions";
import { upsertInternalNoteAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  EmptyRow,
  Feedback,
  Field,
  FormCard,
  PageHeader,
  ResponsiveTable,
  SearchQuery,
  StatusPill,
  SubmitButton,
  Td,
  Th,
  dateInputValue,
  formatDate,
  queryValue
} from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: Promise<SearchQuery>;
};
type AppointmentWithRelations = Prisma.AppointmentGetPayload<{ include: { client: true; assignedLawyer: true; internalNotes: { include: { author: true } } } }>;

export default async function AdminAppointmentsPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const where = session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {};
  const [appointments, lawyers, clients, leads] = await Promise.all([
    db.appointment.findMany({
      where,
      include: { client: true, assignedLawyer: true, internalNotes: { include: { author: true }, orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }] } },
      orderBy: [{ preferredDate: "asc" }, { preferredTime: "asc" }],
      take: 120
    }),
    db.user.findMany({ where: session.role === "LAWYER" ? { id: session.sub } : { role: { in: ["SUPER_ADMIN", "ADMIN", "LAWYER"] }, isActive: true }, orderBy: { name: "asc" } }),
    db.user.findMany({
      where: session.role === "LAWYER"
        ? { role: "CLIENT", OR: [{ clientCases: { some: { assignedLawyerId: session.sub } } }, { appointments: { some: { assignedLawyerId: session.sub } } }] }
        : { role: "CLIENT" },
      orderBy: { name: "asc" },
      take: 200
    }),
    db.lead.findMany({ where: session.role === "LAWYER" ? { assignedUserId: session.sub } : {}, orderBy: { createdAt: "desc" }, take: 200 })
  ]);
  const detailId = queryValue(query, "detail");
  const editing = appointments.find((appointment) => appointment.id === detailId);
  const calendarMode = queryValue(query, "view") === "calendar";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Randevular"
        description="Randevuları oluşturun, atayın, durumlarını yönetin ve takvim altyapısını izleyin."
        actionHref={calendarMode ? "/admin/randevular" : "/admin/randevular?view=calendar"}
        actionLabel={calendarMode ? "Liste görünümü" : "Takvim görünümü"}
      />
      <Feedback query={query} />
      <FormCard title={editing ? "Randevuyu düzenle" : "Yeni randevu"} description="Lead veya müvekkil ile ilişkilendirme opsiyoneldir.">
        <AppointmentForm item={editing} lawyers={lawyers} clients={clients} leads={leads} />
      </FormCard>

      {editing ? (
        <FormCard title="İç notlar" description="Bu randevuya ekip içi not ekleyin.">
          <form action={upsertInternalNoteAction} className="mb-4 grid gap-3">
            <input type="hidden" name="returnPath" value={`/admin/randevular?detail=${editing.id}`} />
            <input type="hidden" name="entityType" value="appointment" />
            <input type="hidden" name="entityId" value={editing.id} />
            <input type="hidden" name="appointmentId" value={editing.id} />
            <Field label="Yeni iç not">
              <Textarea name="content" required />
            </Field>
            <SubmitButton>Not ekle</SubmitButton>
          </form>
          <div className="grid gap-2 text-sm">
            {editing.internalNotes.length ? (
              editing.internalNotes.map((note) => (
                <div key={note.id} className="rounded-md border p-3">
                  <p className="font-medium">{note.author?.name ?? note.author?.email ?? "Sistem"}</p>
                  <p className="mt-1 text-muted-foreground">{note.content}</p>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground">İç not yok.</p>
            )}
          </div>
        </FormCard>
      ) : null}

      {calendarMode ? (
        <FormCard title="Takvim altyapısı" description="Yaklaşan randevular gün bazında gruplanır.">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {appointments.map((appointment) => (
              <div key={appointment.id} className="rounded-md border p-4">
                <p className="font-medium">{formatDate(appointment.preferredDate)} · {appointment.preferredTime}</p>
                <p className="mt-1 text-sm">{appointment.fullName}</p>
                <p className="text-xs text-muted-foreground">{appointment.legalCategory}</p>
                <StatusPill tone={appointment.status === "PENDING" ? "warning" : appointment.status === "REJECTED" || appointment.status === "CANCELLED" ? "danger" : "default"}>
                  {appointmentStatusLabel(appointment.status)}
                </StatusPill>
              </div>
            ))}
          </div>
        </FormCard>
      ) : (
        <FormCard title="Randevu listesi" description={`${appointments.length} randevu listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Ad soyad</Th>
                <Th>Tarih</Th>
                <Th>Kategori</Th>
                <Th>Atama</Th>
                <Th>Durum</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {appointments.length ? (
                appointments.map((appointment) => (
                  <tr key={appointment.id}>
                    <Td>
                      <div className="font-medium">{appointment.fullName}</div>
                      <div className="text-xs text-muted-foreground">{appointment.phone}</div>
                    </Td>
                    <Td>{formatDate(appointment.preferredDate)} {appointment.preferredTime}</Td>
                    <Td>{appointment.legalCategory}</Td>
                    <Td>{appointment.assignedLawyer?.name ?? "-"}</Td>
                    <Td>
                      <StatusPill tone={appointment.status === "PENDING" ? "warning" : appointment.status === "REJECTED" || appointment.status === "CANCELLED" ? "danger" : "default"}>
                        {appointmentStatusLabel(appointment.status)}
                      </StatusPill>
                    </Td>
                    <Td>
                      <div className="grid gap-2">
                        <Link href={`/admin/randevular?detail=${appointment.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                          Düzenle
                        </Link>
                        <div className="flex flex-wrap gap-2">
                          <StatusForm id={appointment.id} status={AppointmentStatus.APPROVED} label="Onayla" />
                          <StatusForm id={appointment.id} status={AppointmentStatus.COMPLETED} label="Tamamlandı" />
                          <StatusForm id={appointment.id} status={AppointmentStatus.CANCELLED} label="İptal" />
                        </div>
                      </div>
                    </Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={6} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>
      )}
    </div>
  );
}

function AppointmentForm({
  item,
  lawyers,
  clients,
  leads
}: {
  item?: AppointmentWithRelations;
  lawyers: Array<{ id: string; name: string | null; email: string }>;
  clients: Array<{ id: string; name: string | null; email: string }>;
  leads: Array<{ id: string; fullName: string; category: string }>;
}) {
  return (
    <form action={upsertAppointmentAdminAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Ad soyad">
          <Input name="fullName" defaultValue={item?.fullName} required />
        </Field>
        <Field label="Telefon">
          <Input name="phone" defaultValue={item?.phone} required />
        </Field>
        <Field label="E-posta">
          <Input name="email" type="email" defaultValue={item?.email ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Tür">
          <Select name="appointmentType" defaultValue={item?.appointmentType ?? AppointmentType.PHONE}>
            {Object.values(AppointmentType).map((type) => (
              <option key={type} value={type}>{appointmentTypeLabel(type)}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tarih">
          <Input name="preferredDate" type="date" defaultValue={dateInputValue(item?.preferredDate)} required />
        </Field>
        <Field label="Saat">
          <Input name="preferredTime" type="time" defaultValue={item?.preferredTime} required />
        </Field>
        <Field label="Durum">
          <Select name="status" defaultValue={item?.status ?? AppointmentStatus.PENDING}>
            {Object.values(AppointmentStatus).map((status) => (
              <option key={status} value={status}>{appointmentStatusLabel(status)}</option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kategori">
          <Input name="legalCategory" defaultValue={item?.legalCategory} required />
        </Field>
        <Field label="Avukat">
          <Select name="assignedLawyerId" defaultValue={item?.assignedLawyerId ?? ""}>
            <option value="">Atanmadı</option>
            {lawyers.map((user) => (
              <option key={user.id} value={user.id}>{user.name ?? user.email}</option>
            ))}
          </Select>
        </Field>
        <Field label="Müvekkil">
          <Select name="clientId" defaultValue={item?.clientId ?? ""}>
            <option value="">Bağlı değil</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>{client.name ?? client.email}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Lead">
        <Select name="leadId" defaultValue={item?.leadId ?? ""}>
          <option value="">Bağlı değil</option>
          {leads.map((lead) => (
            <option key={lead.id} value={lead.id}>{lead.fullName} · {lead.category}</option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Not">
          <Textarea name="note" defaultValue={item?.note ?? ""} />
        </Field>
        <Field label="Admin notu">
          <Textarea name="adminNote" defaultValue={item?.adminNote ?? ""} />
        </Field>
      </div>
      <SubmitButton>{item ? "Randevuyu güncelle" : "Randevu oluştur"}</SubmitButton>
    </form>
  );
}

function StatusForm({ id, status, label }: { id: string; status: AppointmentStatus; label: string }) {
  return (
    <form action={updateAppointmentStatusAdminAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" size="sm" variant={status === AppointmentStatus.APPROVED ? "accent" : "outline"}>
        {status === AppointmentStatus.APPROVED ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : status === AppointmentStatus.CANCELLED ? <XCircle className="h-4 w-4" aria-hidden /> : <CalendarDays className="h-4 w-4" aria-hidden />}
        {label}
      </Button>
    </form>
  );
}

function appointmentStatusLabel(value: string) {
  const labels: Record<string, string> = {
    PENDING: "Bekliyor",
    APPROVED: "Onaylandı",
    REJECTED: "Reddedildi",
    COMPLETED: "Tamamlandı",
    CANCELLED: "İptal"
  };
  return labels[value] ?? value;
}

function appointmentTypeLabel(value: string) {
  const labels: Record<string, string> = {
    PHONE: "Telefon",
    ONLINE: "Online",
    OFFICE: "Ofis"
  };
  return labels[value] ?? value;
}
