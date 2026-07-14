import { redirect } from "next/navigation";
import { updateClientProfileAction } from "@/app/actions/admin-crm-actions";
import { requireClientSession } from "@/lib/auth/client-guard";
import { db } from "@/lib/db/prisma";
import { Feedback, Field, FormCard, SearchQuery, SubmitButton } from "@/components/admin/crm-ui";
import { ClientHeader } from "@/components/client/client-header";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function ClientProfilePage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await requireClientSession("/panel/profilim");
  const user = await db.user.findUnique({ where: { id: session.sub } });
  if (!user) redirect("/giris");

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page max-w-4xl space-y-6 py-8">
        <h1 className="text-2xl font-semibold">Profilim</h1>
        <Feedback query={query} />
        <FormCard title="Profil bilgileri">
          <form action={updateClientProfileAction} className="grid gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Ad soyad"><Input name="name" defaultValue={user.name ?? ""} required /></Field>
              <Field label="E-posta"><Input value={user.email} readOnly /></Field>
              <Field label="Telefon"><Input name="phone" defaultValue={user.phone ?? ""} /></Field>
              <Field label="Şehir"><Input name="city" defaultValue={user.city ?? ""} /></Field>
              <Field label="İlçe"><Input name="district" defaultValue={user.district ?? ""} /></Field>
            </div>
            <Field label="Adres"><Textarea name="address" defaultValue={user.address ?? ""} /></Field>
            <SubmitButton>Profili güncelle</SubmitButton>
          </form>
        </FormCard>
      </section>
    </main>
  );
}
