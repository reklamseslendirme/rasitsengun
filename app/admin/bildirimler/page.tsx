import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { updateNotificationStatusAction, upsertNotificationAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDateTime, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type NotificationWithUser = Prisma.NotificationGetPayload<{ include: { user: true } }>;

export default async function NotificationsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const notificationWhere = session.role === "LAWYER" ? { userId: session.sub } : {};
  const [notifications, users] = await Promise.all([
    db.notification.findMany({ where: notificationWhere, include: { user: true }, orderBy: { createdAt: "desc" }, take: 150 }),
    db.user.findMany({
      where: session.role === "LAWYER" ? { id: session.sub } : { isActive: true },
      orderBy: { name: "asc" },
      take: 300
    })
  ]);
  const editId = queryValue(query, "edit");
  const editing = notifications.find((notification) => notification.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title="Bildirimler" description="Admin ve müvekkil bildirimlerini yönetin." />
      <Feedback query={query} />
      <FormCard title={editing ? "Bildirimi düzenle" : "Yeni bildirim"} description="Bildirimler panelde ve müvekkil bildirim ekranında görünür.">
        <NotificationForm item={editing} users={users} />
      </FormCard>
      <FormCard title="Bildirim listesi" description={`${notifications.length} bildirim listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Bildirim</Th>
              <Th>Kullanıcı</Th>
              <Th>Tür</Th>
              <Th>Durum</Th>
              <Th>Tarih</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {notifications.length ? (
              notifications.map((notification) => (
                <tr key={notification.id}>
                  <Td>
                    <div className="font-medium">{notification.title}</div>
                    <div className="text-xs text-muted-foreground">{notification.body}</div>
                  </Td>
                  <Td>{notification.user.name ?? notification.user.email}</Td>
                  <Td>{notification.type} · {priorityLabel(notification.priority)}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      {notification.readAt ? <StatusPill tone="muted">Okundu</StatusPill> : <StatusPill tone="warning">Yeni</StatusPill>}
                      {notification.isArchived ? <StatusPill tone="muted">Arşiv</StatusPill> : null}
                    </div>
                  </Td>
                  <Td>{formatDateTime(notification.createdAt)}</Td>
                  <Td>
                    <div className="grid gap-2">
                      <Link href={`/admin/bildirimler?edit=${notification.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                      <div className="flex flex-wrap gap-2">
                        <NotificationStatusForm id={notification.id} action="read" label="Okundu" />
                        <NotificationStatusForm id={notification.id} action={notification.isArchived ? "restore" : "archive"} label={notification.isArchived ? "Geri al" : "Arşivle"} />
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

function NotificationForm({ item, users }: { item?: NotificationWithUser; users: Array<{ id: string; name: string | null; email: string }> }) {
  return (
    <form action={upsertNotificationAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/bildirimler?edit=${item.id}` : "/admin/bildirimler"} />
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kullanıcı">
          <Select name="userId" defaultValue={item?.userId ?? ""} required>
            <option value="">Seçiniz</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.name ?? user.email}</option>)}
          </Select>
        </Field>
        <Field label="Tür">
          <Select name="type" defaultValue={item?.type ?? "info"}>
            <option value="info">Bilgi</option>
            <option value="success">Başarılı</option>
            <option value="warning">Uyarı</option>
            <option value="error">Hata</option>
          </Select>
        </Field>
        <Field label="Öncelik">
          <Select name="priority" defaultValue={item?.priority ?? "normal"}>
            <option value="low">Düşük</option>
            <option value="normal">Normal</option>
            <option value="high">Yüksek</option>
            <option value="critical">Kritik</option>
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kanal">
          <Select name="channel" defaultValue={item?.channel ?? "in_app"}>
            <option value="in_app">Panel içi</option>
            <option value="email">E-posta</option>
            <option value="sms">SMS</option>
          </Select>
        </Field>
        <Field label="Varlık türü">
          <Input name="entityType" defaultValue={item?.entityType ?? ""} placeholder="case, lead, appointment" />
        </Field>
        <Field label="Varlık ID">
          <Input name="entityId" defaultValue={item?.entityId ?? ""} />
        </Field>
      </div>
      <Field label="Başlık">
        <Input name="title" defaultValue={item?.title ?? ""} required />
      </Field>
      <Field label="Mesaj">
        <Textarea name="body" defaultValue={item?.body ?? ""} required />
      </Field>
      <Field label="Aksiyon linki">
        <Input name="actionUrl" defaultValue={item?.actionUrl ?? ""} placeholder="/admin/dosyalar?detail=..." />
      </Field>
      <CheckboxField name="isArchived" label="Arşivde" defaultChecked={item?.isArchived ?? false} />
      <SubmitButton>{item ? "Bildirimi güncelle" : "Bildirim oluştur"}</SubmitButton>
    </form>
  );
}

function NotificationStatusForm({ id, action, label }: { id: string; action: string; label: string }) {
  return (
    <form action={updateNotificationStatusAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="returnPath" value="/admin/bildirimler" />
      <Button type="submit" size="sm" variant="outline">{label}</Button>
    </form>
  );
}

function priorityLabel(value: string) {
  const labels: Record<string, string> = {
    low: "Düşük",
    normal: "Normal",
    high: "Yüksek",
    critical: "Kritik"
  };
  return labels[value] ?? value;
}
