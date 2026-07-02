import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { upsertHearingAction, updateHearingStatusAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, dateInputValue, formatDate, queryValue } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type HearingWithCase = Prisma.HearingGetPayload<{ include: { clientCase: { include: { client: true; assignedLawyer: true } } } }>;

const hearingStatuses = [
  ["scheduled", "Planlandı"],
  ["postponed", "Ertelendi"],
  ["completed", "Tamamlandı"],
  ["cancelled", "İptal"]
] as const;

export default async function HearingsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const caseWhere = session.role === "LAWYER" ? { assignedLawyerId: session.sub } : {};
  const hearingWhere = session.role === "LAWYER" ? { clientCase: { assignedLawyerId: session.sub } } : {};

  const [hearings, cases] = await Promise.all([
    db.hearing.findMany({
      where: hearingWhere,
      include: { clientCase: { include: { client: true, assignedLawyer: true } } },
      orderBy: { hearingDate: "asc" },
      take: 150
    }),
    db.clientCase.findMany({ where: caseWhere, include: { client: true }, orderBy: { createdAt: "desc" }, take: 200 })
  ]);

  const editId = queryValue(query, "edit");
  const editing = hearings.find((hearing) => hearing.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title="Duruşmalar" description="Dosyalara bağlı duruşma tarihlerini ve mahkeme bilgilerini yönetin." />
      <Feedback query={query} />
      <FormCard title={editing ? "Duruşmayı düzenle" : "Yeni duruşma"} description="Duruşma kaydı dosya detayında da görünür.">
        <HearingForm item={editing} cases={cases} />
      </FormCard>
      <FormCard title="Duruşma listesi" description={`${hearings.length} duruşma listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Duruşma</Th>
              <Th>Dosya</Th>
              <Th>Mahkeme</Th>
              <Th>Tarih</Th>
              <Th>Durum</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {hearings.length ? (
              hearings.map((hearing) => (
                <tr key={hearing.id}>
                  <Td>
                    <div className="font-medium">{hearing.title}</div>
                    <div className="text-xs text-muted-foreground">{hearing.notes ?? "Not yok"}</div>
                  </Td>
                  <Td>{hearing.clientCase?.title ?? "-"}</Td>
                  <Td>{hearing.courtName ?? "-"}</Td>
                  <Td>{formatDate(hearing.hearingDate)} {hearing.hearingTime ?? ""}</Td>
                  <Td><StatusPill tone={hearing.status === "scheduled" ? "warning" : hearing.status === "cancelled" ? "danger" : "default"}>{hearingStatusLabel(hearing.status)}</StatusPill></Td>
                  <Td>
                    <div className="grid gap-2">
                      <Link href={`/admin/durusmalar?edit=${hearing.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                      <div className="flex flex-wrap gap-2">
                        <HearingStatusForm id={hearing.id} status="completed" label="Tamamlandı" />
                        <HearingStatusForm id={hearing.id} status="postponed" label="Ertelendi" />
                        <HearingStatusForm id={hearing.id} status="cancelled" label="İptal" />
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
    </div>
  );
}

function HearingForm({ item, cases }: { item?: HearingWithCase; cases: Array<{ id: string; title: string; client: { name: string | null; email: string } }> }) {
  return (
    <form action={upsertHearingAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/durusmalar?edit=${item.id}` : "/admin/durusmalar"} />
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Dosya">
          <Select name="caseId" defaultValue={item?.caseId ?? ""}>
            <option value="">Bağlı değil</option>
            {cases.map((clientCase) => <option key={clientCase.id} value={clientCase.id}>{clientCase.title} · {clientCase.client.name ?? clientCase.client.email}</option>)}
          </Select>
        </Field>
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title ?? ""} required />
        </Field>
        <Field label="Mahkeme adı">
          <Input name="courtName" defaultValue={item?.courtName ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Tarih">
          <Input name="hearingDate" type="date" defaultValue={dateInputValue(item?.hearingDate)} required />
        </Field>
        <Field label="Saat">
          <Input name="hearingTime" type="time" defaultValue={item?.hearingTime ?? ""} />
        </Field>
        <Field label="Durum">
          <Select name="status" defaultValue={item?.status ?? "scheduled"}>
            {hearingStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="Notlar">
        <Textarea name="notes" defaultValue={item?.notes ?? ""} />
      </Field>
      <SubmitButton>{item ? "Duruşmayı güncelle" : "Duruşma oluştur"}</SubmitButton>
    </form>
  );
}

function HearingStatusForm({ id, status, label }: { id: string; status: string; label: string }) {
  return (
    <form action={updateHearingStatusAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="returnPath" value="/admin/durusmalar" />
      <Button type="submit" size="sm" variant="outline">{label}</Button>
    </form>
  );
}

function hearingStatusLabel(value: string) {
  return hearingStatuses.find(([status]) => status === value)?.[1] ?? value;
}
