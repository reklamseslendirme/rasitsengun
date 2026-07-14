import Link from "next/link";
import { redirect } from "next/navigation";
import { Role, type Prisma } from "@prisma/client";
import { deactivateUserAction, resetUserPasswordAction, upsertUserAdminAction } from "@/app/actions/admin-crm-actions";
import { auth } from "@/lib/auth/session";
import { canManageUsers } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type UserWithProfile = Prisma.UserGetPayload<{ include: { lawyerProfile: true } }>;

export default async function UsersAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageUsers(session.role)) redirect("/admin");

  const users = await db.user.findMany({
    where: session.role === "ADMIN" ? { role: { not: "SUPER_ADMIN" } } : {},
    include: { lawyerProfile: true },
    orderBy: { createdAt: "desc" },
    take: 150
  });
  const detailId = queryValue(query, "detail");
  const editing = users.find((user) => user.id === detailId);

  return (
    <div className="space-y-6">
      <PageHeader title="Kullanıcılar" description="Admin, avukat, asistan, editor ve müvekkil kullanıcılarını yönetin." />
      <Feedback query={query} />
      <FormCard title={editing ? "Kullanıcıyı düzenle" : "Yeni kullanıcı"} description="Rol değişikliği sadece admin yetkisiyle yapılır.">
        <UserForm item={editing} actorRole={session.role} />
      </FormCard>
      <div className="grid gap-6 xl:grid-cols-[1fr_0.8fr]">
        <FormCard title="Kullanıcı listesi" description={`${users.length} kullanıcı listeleniyor.`}>
          <ResponsiveTable>
            <thead><tr><Th>Ad</Th><Th>E-posta</Th><Th>Rol</Th><Th>Durum</Th><Th>İşlem</Th></tr></thead>
            <tbody>
              {users.length ? users.map((user) => (
                <tr key={user.id}>
                  <Td>{user.name ?? "-"}</Td>
                  <Td>{user.email}</Td>
                  <Td>{roleLabel(user.role)}</Td>
                  <Td><StatusPill tone={user.isActive ? "default" : "muted"}>{user.isActive ? "Aktif" : "Pasif"}</StatusPill></Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      <Link href={`/admin/kullanicilar?detail=${user.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                      <form action={deactivateUserAction}>
                        <input type="hidden" name="id" value={user.id} />
                        <Button type="submit" size="sm" variant="outline" disabled={user.id === session.sub}>Pasife al</Button>
                      </form>
                    </div>
                  </Td>
                </tr>
              )) : <EmptyRow colSpan={5} />}
            </tbody>
          </ResponsiveTable>
        </FormCard>
        <FormCard title="Şifre sıfırlama" description={editing ? `${editing.email} için yeni şifre belirleyin.` : "İşlem için kullanıcı seçin."}>
          {editing ? (
            <form action={resetUserPasswordAction} className="grid gap-4">
              <input type="hidden" name="id" value={editing.id} />
              <Field label="Yeni şifre">
                <Input name="password" type="password" minLength={8} required />
              </Field>
              <SubmitButton>Şifreyi sıfırla</SubmitButton>
            </form>
          ) : <p className="text-sm text-muted-foreground">Kullanıcı seçilmedi.</p>}
        </FormCard>
      </div>
    </div>
  );
}

function UserForm({ item, actorRole }: { item?: UserWithProfile; actorRole: Role }) {
  const profile = item?.lawyerProfile;
  return (
    <form action={upsertUserAdminAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Ad soyad">
          <Input name="name" defaultValue={item?.name ?? ""} required />
        </Field>
        <Field label="E-posta">
          <Input name="email" type="email" defaultValue={item?.email ?? ""} required />
        </Field>
        <Field label="Telefon">
          <Input name="phone" defaultValue={item?.phone ?? ""} />
        </Field>
        <Field label="Rol">
          <Select name="role" defaultValue={item?.role ?? Role.CLIENT}>
            {Object.values(Role).filter((role) => actorRole === "SUPER_ADMIN" || role !== "SUPER_ADMIN").map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <CheckboxField name="isActive" label="Kullanıcı aktif" defaultChecked={item?.isActive ?? true} />
        <Field label="Geçici şifre">
          <Input name="password" type="password" placeholder={item ? "Boş bırakılırsa değişmez" : "İsteğe bağlı"} />
        </Field>
      </div>
      <div className="rounded-lg border p-4">
        <p className="mb-3 font-medium">LawyerProfile</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Ünvan">
            <Input name="lawyerTitle" defaultValue={profile?.title ?? ""} />
          </Field>
          <Field label="Baro">
            <Input name="barAssociation" defaultValue={profile?.barAssociation ?? ""} />
          </Field>
          <Field label="Baro sicil">
            <Input name="barNumber" defaultValue={profile?.barNumber ?? ""} />
          </Field>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="TBB no">
            <Input name="tbbNumber" defaultValue={profile?.tbbNumber ?? ""} />
          </Field>
          <CheckboxField name="lawyerPublished" label="Profil yayında" defaultChecked={profile?.isPublished ?? false} />
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Uzmanlıklar">
            <Textarea name="specialtiesText" defaultValue={Array.isArray(profile?.specialties) ? profile.specialties.join("\n") : ""} />
          </Field>
          <Field label="Biyografi">
            <Textarea name="lawyerBio" defaultValue={profile?.bio ?? ""} />
          </Field>
        </div>
      </div>
      <SubmitButton>{item ? "Kullanıcıyı güncelle" : "Kullanıcı oluştur"}</SubmitButton>
    </form>
  );
}

function roleLabel(role: string) {
  const labels: Record<string, string> = {
    SUPER_ADMIN: "Süper Admin",
    ADMIN: "Admin",
    LAWYER: "Avukat",
    ASSISTANT: "Asistan",
    EDITOR: "Editor",
    CLIENT: "Müvekkil"
  };
  return labels[role] ?? role;
}
