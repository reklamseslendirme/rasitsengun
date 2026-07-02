import Link from "next/link";
import { redirect } from "next/navigation";
import type { AISetting } from "@prisma/client";
import { upsertAISettingAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageUsers } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDate, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function AISettingsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageUsers(session.role)) redirect("/admin");

  const settings = await db.aISetting.findMany({ orderBy: [{ group: "asc" }, { key: "asc" }] });
  const editId = queryValue(query, "edit");
  const editing = settings.find((setting) => setting.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title="AI Ayarları" description="AI adapter, mock provider ve bilgi tabanı ayarlarını yönetin." />
      <Feedback query={query} />
      <FormCard title={editing ? "AI ayarını düzenle" : "Yeni AI ayarı"} description="JSON değerleri desteklenir; düz metin girilirse string olarak saklanır.">
        <AISettingForm item={editing} />
      </FormCard>
      <FormCard title="AI ayar listesi" description={`${settings.length} ayar listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Key</Th>
              <Th>Grup</Th>
              <Th>Değer</Th>
              <Th>Gizli</Th>
              <Th>Güncelleme</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {settings.length ? (
              settings.map((setting) => (
                <tr key={setting.id}>
                  <Td><span className="font-medium">{setting.key}</span></Td>
                  <Td>{setting.group}</Td>
                  <Td><code className="line-clamp-2 text-xs">{stringifyValue(setting.value)}</code></Td>
                  <Td>{setting.isSecret ? <StatusPill tone="warning">Gizli</StatusPill> : <StatusPill tone="muted">Açık</StatusPill>}</Td>
                  <Td>{formatDate(setting.updatedAt)}</Td>
                  <Td>
                    <Link href={`/admin/ai-ayarlari?edit=${setting.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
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

function AISettingForm({ item }: { item?: AISetting }) {
  return (
    <form action={upsertAISettingAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/ai-ayarlari?edit=${item.id}` : "/admin/ai-ayarlari"} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Key">
          <Input name="key" defaultValue={item?.key ?? ""} placeholder="provider" required />
        </Field>
        <Field label="Grup">
          <Input name="group" defaultValue={item?.group ?? "ai"} required />
        </Field>
      </div>
      <Field label="Değer">
        <Textarea name="valueText" defaultValue={item ? stringifyValue(item.value) : "\"mock\""} required />
      </Field>
      <CheckboxField name="isSecret" label="Gizli ayar" defaultChecked={item?.isSecret ?? false} />
      <SubmitButton>{item ? "Ayarı güncelle" : "Ayar oluştur"}</SubmitButton>
    </form>
  );
}

function stringifyValue(value: unknown) {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
