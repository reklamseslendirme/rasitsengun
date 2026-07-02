import { redirect } from "next/navigation";
import { AppointmentType } from "@prisma/client";
import { clientCreateAppointmentAction } from "@/app/actions/admin-crm-actions";
import { auth } from "@/lib/auth/session";
import { db } from "@/lib/db/prisma";
import { getPublicServiceAreas } from "@/lib/content/public-content";
import { DataTable } from "@/components/admin/data-table";
import { Feedback, Field, FormCard, SearchQuery, formatDate } from "@/components/admin/crm-ui";
import { ClientHeader } from "@/components/client/client-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function ClientAppointmentsPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session) redirect("/giris");
  const [appointments, services] = await Promise.all([
    db.appointment.findMany({ where: { clientId: session.sub }, orderBy: { createdAt: "desc" } }),
    getPublicServiceAreas(30)
  ]);

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-8">
        <h1 className="text-2xl font-semibold">Randevularım</h1>
        <Feedback query={query} />
        <FormCard title="Yeni randevu talebi">
          <form action={clientCreateAppointmentAction} className="grid gap-4">
            <div className="grid gap-4 md:grid-cols-4">
              <Field label="Tür">
                <Select name="appointmentType" defaultValue={AppointmentType.PHONE}>
                  <option value="PHONE">Telefon</option>
                  <option value="ONLINE">Online</option>
                  <option value="OFFICE">Ofis</option>
                </Select>
              </Field>
              <Field label="Tarih"><Input name="preferredDate" type="date" required /></Field>
              <Field label="Saat"><Input name="preferredTime" type="time" required /></Field>
              <Field label="Kategori">
                <Select name="legalCategory" defaultValue="" required>
                  <option value="">Seçiniz</option>
                  {services.map((service) => <option key={service.slug} value={service.title}>{service.title}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Not"><Textarea name="note" /></Field>
            <ConsentCheckbox name="kvkkConsent">KVKK aydınlatmasını okudum.</ConsentCheckbox>
            <ConsentCheckbox name="legalDisclaimerConsent">Bu talebin hukuki tavsiye olmadığını kabul ediyorum.</ConsentCheckbox>
            <Button type="submit">Randevu talebi oluştur</Button>
          </form>
        </FormCard>
        <DataTable
          columns={["Tarih", "Saat", "Kategori", "Tür", "Durum"]}
          rows={appointments.map((item) => [formatDate(item.preferredDate), item.preferredTime, item.legalCategory, item.appointmentType, item.status])}
        />
      </section>
    </main>
  );
}
