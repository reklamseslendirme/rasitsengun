import Link from "next/link";
import { redirect } from "next/navigation";
import { deactivateClientAction, upsertClientAdminAction } from "@/app/actions/admin-crm-actions";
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

export default async function ClientsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");
  if (session.role === "LAWYER") redirect("/admin");

  const clients = await db.user.findMany({
    where: { role: "CLIENT" },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const detailId = queryValue(query, "detail");
  const editing = clients.find((client) => client.id === detailId);
  const detail = detailId
    ? await db.user.findUnique({
        where: { id: detailId },
        include: {
          clientCases: { orderBy: { createdAt: "desc" } },
          appointments: { orderBy: { createdAt: "desc" } },
          documents: { orderBy: { uploadedAt: "desc" } },
          clientInternalNotes: { include: { author: true }, orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }] }
        }
      })
    : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Müvekkiller" description="Müvekkil kayıtları, iletişim bilgileri ve ilişkili CRM verileri." />
      <Feedback query={query} />
      <FormCard title={editing ? "Müvekkili düzenle" : "Yeni müvekkil"} description="Kimlik bilgisi alanı masked tutulur; açık kimlik numarası saklanmaz.">
        <ClientForm item={editing} />
      </FormCard>
      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <FormCard title="Müvekkil listesi" description={`${clients.length} müvekkil listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Ad soyad</Th>
                <Th>İletişim</Th>
                <Th>Durum</Th>
                <Th>Tarih</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {clients.length ? (
                clients.map((client) => (
                  <tr key={client.id}>
                    <Td>{client.name ?? "-"}</Td>
                    <Td>
                      <div>{client.email}</div>
                      <div className="text-xs text-muted-foreground">{client.phone ?? "-"}</div>
                    </Td>
                    <Td>
                      <StatusPill tone={client.isActive ? "default" : "muted"}>{clientStatusLabel(client.clientStatus)}</StatusPill>
                    </Td>
                    <Td>{formatDate(client.createdAt)}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-2">
                        <Link href={`/admin/muvekkiller?detail=${client.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                          Detay
                        </Link>
                        <form action={deactivateClientAction}>
                          <input type="hidden" name="id" value={client.id} />
                          <Button type="submit" variant="outline" size="sm">
                            Pasife al
                          </Button>
                        </form>
                      </div>
                    </Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={5} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>
        <FormCard title="Müvekkil detay" description={detail ? `${detail.name ?? detail.email} ilişkili kayıtları` : "Detay için müvekkil seçin."}>
          {detail ? (
            <div className="grid gap-5">
              <div className="grid gap-2 rounded-md border p-4 text-sm">
                <p><strong>Şehir:</strong> {detail.city ?? "-"}</p>
                <p><strong>İlçe:</strong> {detail.district ?? "-"}</p>
                <p><strong>Adres:</strong> {detail.address ?? "-"}</p>
                <p><strong>Kimlik:</strong> {detail.identityMasked ?? "-"}</p>
                <p><strong>Not:</strong> {detail.notes ?? "-"}</p>
              </div>
              <Summary title="Dosyalar" items={detail.clientCases.map((item) => `${item.title} · ${item.status}`)} />
              <Summary title="Randevular" items={detail.appointments.map((item) => `${formatDate(item.preferredDate)} ${item.preferredTime} · ${item.status}`)} />
              <Summary title="Belgeler" items={detail.documents.map((item) => `${item.fileName} · ${item.documentType}`)} />
              <div>
                <p className="font-medium">İç notlar</p>
                <form action={upsertInternalNoteAction} className="mt-2 grid gap-3 rounded-md border p-3">
                  <input type="hidden" name="returnPath" value={`/admin/muvekkiller?detail=${detail.id}`} />
                  <input type="hidden" name="entityType" value="client" />
                  <input type="hidden" name="entityId" value={detail.id} />
                  <input type="hidden" name="clientId" value={detail.id} />
                  <Field label="Yeni iç not">
                    <Textarea name="content" required />
                  </Field>
                  <SubmitButton>Not ekle</SubmitButton>
                </form>
                <div className="mt-2 grid gap-2 text-sm text-muted-foreground">
                  {detail.clientInternalNotes.length ? detail.clientInternalNotes.map((note) => (
                    <p key={note.id} className="rounded-md border p-2">{note.content}</p>
                  )) : <p>Kayıt yok.</p>}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Kayıt seçilmedi.</p>
          )}
        </FormCard>
      </div>
    </div>
  );
}

function ClientForm({ item }: { item?: { id: string; name: string | null; email: string; phone: string | null; city: string | null; district: string | null; address: string | null; identityMasked: string | null; notes: string | null; clientStatus: string } }) {
  return (
    <form action={upsertClientAdminAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Ad soyad">
          <Input name="name" defaultValue={item?.name ?? ""} required />
        </Field>
        <Field label="E-posta">
          <Input name="email" type="email" defaultValue={item?.email ?? ""} required />
        </Field>
        <Field label="Telefon">
          <Input name="phone" defaultValue={item?.phone ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Şehir">
          <Input name="city" defaultValue={item?.city ?? ""} />
        </Field>
        <Field label="İlçe">
          <Input name="district" defaultValue={item?.district ?? ""} />
        </Field>
        <Field label="Kimlik masked">
          <Input name="identityMasked" defaultValue={item?.identityMasked ?? ""} placeholder="*********123" />
        </Field>
        <Field label="Durum">
          <Select name="clientStatus" defaultValue={item?.clientStatus ?? "active"}>
            <option value="active">Aktif</option>
            <option value="candidate">Aday</option>
            <option value="inactive">Pasif</option>
          </Select>
        </Field>
      </div>
      <Field label="Adres">
        <Textarea name="address" defaultValue={item?.address ?? ""} />
      </Field>
      <Field label="Notlar">
        <Textarea name="notes" defaultValue={item?.notes ?? ""} />
      </Field>
      <Field label="Geçici şifre">
        <Input name="password" type="password" placeholder={item ? "Boş bırakılırsa değişmez" : "İsteğe bağlı"} />
      </Field>
      <SubmitButton>{item ? "Müvekkili güncelle" : "Müvekkil oluştur"}</SubmitButton>
    </form>
  );
}

function Summary({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="font-medium">{title}</p>
      <div className="mt-2 grid gap-2 text-sm text-muted-foreground">
        {items.length ? items.map((item) => <p key={item} className="rounded-md border p-2">{item}</p>) : <p>Kayıt yok.</p>}
      </div>
    </div>
  );
}

function clientStatusLabel(value: string) {
  const labels: Record<string, string> = {
    active: "Aktif",
    candidate: "Aday",
    inactive: "Pasif"
  };
  return labels[value] ?? value;
}
