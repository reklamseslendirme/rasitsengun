import Link from "next/link";
import { redirect } from "next/navigation";
import { AppointmentType, UrgencyLevel } from "@prisma/client";
import { Download, FolderPlus, UserPlus } from "lucide-react";
import {
  convertLeadToAppointmentAction,
  convertLeadToCaseAction,
  convertLeadToClientAction,
  updateLeadAdminAction
} from "@/app/actions/admin-crm-actions";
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
  formatDate,
  queryValue
} from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: Promise<SearchQuery>;
};

const leadStatuses = [
  ["new", "Yeni"],
  ["reviewing", "İnceleniyor"],
  ["appointment_scheduled", "Randevu planlandı"],
  ["client_converted", "Müvekkile dönüştü"],
  ["case_opened", "Dosya açıldı"],
  ["rejected", "Reddedildi"],
  ["closed", "Kapandı"]
] as const;

export default async function AdminLeadsPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const where = session.role === "LAWYER" ? { assignedUserId: session.sub } : {};
  const [leads, assignableUsers] = await Promise.all([
    db.lead.findMany({ where, orderBy: { createdAt: "desc" }, take: 80 }),
    db.user.findMany({
      where: { role: { in: ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT"] }, isActive: true },
      orderBy: { name: "asc" }
    })
  ]);
  const detailId = queryValue(query, "detail") || leads[0]?.id || "";
  const detail = detailId
    ? await db.lead.findFirst({
        where: { id: detailId, ...where },
        include: {
          documents: true,
          internalNotes: { include: { author: true }, orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }] }
        }
      })
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ön Görüşme Talepleri"
        description="Public formdan gelen talepleri inceleyin, atayın ve CRM kaydına dönüştürün."
        actionHref="/admin/leads/export"
        actionLabel="CSV export"
      />
      <Feedback query={query} />
      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <FormCard title="Talepler" description={`${leads.length} kayıt listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Ad soyad</Th>
                <Th>Kategori</Th>
                <Th>Durum</Th>
                <Th>Aciliyet</Th>
                <Th>Tarih</Th>
                <Th>Detay</Th>
              </tr>
            </thead>
            <tbody>
              {leads.length ? (
                leads.map((lead) => (
                  <tr key={lead.id}>
                    <Td>
                      <div className="font-medium">{lead.fullName}</div>
                      <div className="text-xs text-muted-foreground">{lead.phone}</div>
                    </Td>
                    <Td>{lead.category}</Td>
                    <Td>
                      <StatusPill tone={lead.status === "new" ? "warning" : lead.status === "rejected" ? "danger" : "default"}>{leadStatusLabel(lead.status)}</StatusPill>
                    </Td>
                    <Td>{urgencyLabel(lead.urgency)}</Td>
                    <Td>{formatDate(lead.createdAt)}</Td>
                    <Td>
                      <Link href={`/admin/leads?detail=${lead.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                        Aç
                      </Link>
                    </Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={6} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>

        {detail ? (
          <div className="space-y-6">
            <FormCard title={detail.fullName} description={`${detail.category} · ${detail.city}${detail.district ? ` / ${detail.district}` : ""}`}>
              <div className="grid gap-4">
                <div className="rounded-md border bg-secondary p-4 text-sm leading-6">
                  <p className="font-medium">Özet</p>
                  <p className="mt-2 text-muted-foreground">{detail.summary}</p>
                </div>
                <form action={updateLeadAdminAction} className="grid gap-4">
                  <input type="hidden" name="id" value={detail.id} />
                  <div className="grid gap-4 md:grid-cols-3">
                    <Field label="Durum">
                      <Select name="status" defaultValue={detail.status}>
                        {leadStatuses.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Aciliyet">
                      <Select name="urgency" defaultValue={detail.urgency}>
                        {Object.values(UrgencyLevel).map((value) => (
                          <option key={value} value={value}>
                            {urgencyLabel(value)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Atama">
                      <Select name="assignedUserId" defaultValue={detail.assignedUserId ?? ""}>
                        <option value="">Atanmadı</option>
                        {assignableUsers.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.name ?? user.email}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <Field label="İç not">
                    <Textarea name="internalNote" defaultValue={detail.internalNote ?? ""} />
                  </Field>
                  <SubmitButton>Kaydet</SubmitButton>
                </form>
              </div>
            </FormCard>

            <FormCard title="İç notlar" description="Bu ön görüşme talebine ekip içi not ekleyin.">
              <form action={upsertInternalNoteAction} className="mb-4 grid gap-3">
                <input type="hidden" name="returnPath" value={`/admin/leads?detail=${detail.id}`} />
                <input type="hidden" name="entityType" value="lead" />
                <input type="hidden" name="entityId" value={detail.id} />
                <input type="hidden" name="leadId" value={detail.id} />
                <Field label="Yeni iç not">
                  <Textarea name="content" required />
                </Field>
                <SubmitButton>Not ekle</SubmitButton>
              </form>
              <div className="grid gap-2 text-sm">
                {detail.internalNotes.length ? (
                  detail.internalNotes.map((note) => (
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

            <div className="grid gap-4 md:grid-cols-3">
              <form action={convertLeadToClientAction} className="rounded-lg border bg-white p-4">
                <input type="hidden" name="leadId" value={detail.id} />
                <p className="font-medium">Müvekkile dönüştür</p>
                <p className="mt-2 min-h-12 text-sm text-muted-foreground">Lead bilgilerinden müvekkil kullanıcı kaydı oluşturur.</p>
                <Button type="submit" className="mt-4 w-full">
                  <UserPlus className="h-4 w-4" aria-hidden />
                  Dönüştür
                </Button>
              </form>

              <form action={convertLeadToAppointmentAction} className="grid gap-3 rounded-lg border bg-white p-4">
                <input type="hidden" name="leadId" value={detail.id} />
                <p className="font-medium">Randevuya dönüştür</p>
                <Select name="appointmentType" defaultValue={AppointmentType.PHONE}>
                  {Object.values(AppointmentType).map((type) => (
                    <option key={type} value={type}>
                      {appointmentTypeLabel(type)}
                    </option>
                  ))}
                </Select>
                <Input name="preferredDate" type="date" required />
                <Input name="preferredTime" type="time" required />
                <Select name="assignedLawyerId" defaultValue={detail.assignedUserId ?? ""}>
                  <option value="">Avukat seç</option>
                  {assignableUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name ?? user.email}
                    </option>
                  ))}
                </Select>
                <Button type="submit" className="w-full">
                  Randevu oluştur
                </Button>
              </form>

              <form action={convertLeadToCaseAction} className="grid gap-3 rounded-lg border bg-white p-4">
                <input type="hidden" name="leadId" value={detail.id} />
                <p className="font-medium">Dosya aç</p>
                <Input name="title" defaultValue={`${detail.category} dosyası`} required />
                <Select name="assignedLawyerId" defaultValue={detail.assignedUserId ?? ""}>
                  <option value="">Sorumlu seç</option>
                  {assignableUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name ?? user.email}
                    </option>
                  ))}
                </Select>
                <Input name="courtName" placeholder="Mahkeme adı" />
                <Input name="caseNumber" placeholder="Dosya numarası" />
                <Input name="opposingParty" placeholder="Karşı taraf" />
                <Textarea name="description" defaultValue={detail.summary} required />
                <Button type="submit" className="w-full">
                  <FolderPlus className="h-4 w-4" aria-hidden />
                  Dosya aç
                </Button>
              </form>
            </div>

            <FormCard title="Belgeler" description="Bu lead ile ilişkili yüklenen belgeler.">
              <div className="grid gap-2 text-sm">
                {detail.documents.length ? (
                  detail.documents.map((document) => (
                    <a key={document.id} href={`/api/documents/${document.id}/download`} className="rounded-md border p-3 font-medium text-primary underline">
                      {document.fileName}
                    </a>
                  ))
                ) : (
                  <p className="text-muted-foreground">Belge yok.</p>
                )}
              </div>
            </FormCard>
          </div>
        ) : (
          <FormCard title="Detay" description="Detay görüntülemek için bir kayıt seçin.">
            <p className="text-sm text-muted-foreground">Henüz ön görüşme kaydı yok.</p>
          </FormCard>
        )}
      </div>
      <Link href="/admin/leads/export" className={buttonVariants({ variant: "outline" })}>
        <Download className="h-4 w-4" aria-hidden />
        Export altyapısı
      </Link>
    </div>
  );
}

function leadStatusLabel(status: string) {
  return leadStatuses.find(([value]) => value === status)?.[1] ?? status;
}

function urgencyLabel(value: string) {
  const labels: Record<string, string> = {
    LOW: "Düşük",
    MEDIUM: "Orta",
    HIGH: "Yüksek",
    CRITICAL: "Kritik"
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
