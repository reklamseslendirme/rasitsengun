import { redirect } from "next/navigation";
import { Activity, Database, Mail, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { testMailProviderConnectionAction } from "@/app/actions/mail-actions";
import { createSystemHealthCheckAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageUsers } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { getMailProviderStatus } from "@/lib/mail/provider";
import { DashboardCard } from "@/components/admin/dashboard-card";
import { EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDateTime } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function SystemHealthAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageUsers(session.role)) redirect("/admin");

  let databaseStatus = "healthy";
  let databaseMessage = "Veritabanı erişilebilir.";
  try {
    await db.user.count();
  } catch {
    databaseStatus = "down";
    databaseMessage = "Veritabanı sorgusu başarısız.";
  }

  const [healthChecks, taskCount, notificationCount, aiSettingsCount] = await Promise.all([
    db.systemHealthCheck.findMany({ orderBy: { checkedAt: "desc" }, take: 100 }),
    db.task.count({ where: { status: { in: ["open", "in_progress"] } } }),
    db.notification.count({ where: { readAt: null, isArchived: false } }),
    db.aISetting.count()
  ]);
  const mailStatus = getMailProviderStatus();
  const databaseMetadata = JSON.stringify({
    databaseUrl: process.env.DATABASE_URL?.startsWith("file:") ? "sqlite-local" : "configured"
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Sistem Sağlığı" description="Local geliştirme ortamı ve sistem bileşenlerinin temel sağlık görünümü." />
      <Feedback query={query} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <DashboardCard title="Database" value={databaseStatus === "healthy" ? "Sağlıklı" : "Hata"} icon={Database} />
        <DashboardCard title="Bekleyen görev" value={taskCount} icon={Activity} />
        <DashboardCard title="Yeni bildirim" value={notificationCount} icon={ShieldCheck} />
        <DashboardCard title="AI ayarı" value={aiSettingsCount} icon={SlidersHorizontal} />
        <DashboardCard title="E-posta" value={mailStatus.effectiveProvider === "SMTP" ? "SMTP hazır" : "Mock"} icon={Mail} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
        <div className="space-y-6">
          <FormCard title="E-posta provider testi" description={mailStatus.effectiveProvider === "SMTP" ? "SMTP bağlantısı doğrulanır; test maili gönderilmez." : "E-posta provider yapılandırılmamış; mock mod aktif."}>
            <div className="space-y-4 text-sm text-muted-foreground">
              <p>Aktif provider: <strong className="text-foreground">{mailStatus.effectiveProvider}</strong></p>
              <p>Varsayılan alıcı: <strong className="text-foreground">{mailStatus.defaultRecipient}</strong></p>
              {session.role === "SUPER_ADMIN" ? (
                <form action={testMailProviderConnectionAction}>
                  <SubmitButton>E-posta bağlantısını test et</SubmitButton>
                </form>
              ) : (
                <p>Bağlantı testi yalnızca SUPER_ADMIN tarafından çalıştırılabilir.</p>
              )}
            </div>
          </FormCard>

          <FormCard title="Manuel sağlık kaydı" description="Gerektiğinde servis durumu için manuel kayıt ekleyin.">
            <form action={createSystemHealthCheckAction} className="grid gap-4">
              <input type="hidden" name="returnPath" value="/admin/sistem-sagligi" />
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Servis">
                  <Input name="service" defaultValue="database" required />
                </Field>
                <Field label="Durum">
                  <Select name="status" defaultValue={databaseStatus}>
                    <option value="healthy">Sağlıklı</option>
                    <option value="warning">Uyarı</option>
                    <option value="down">Kesinti</option>
                  </Select>
                </Field>
              </div>
              <Field label="Mesaj">
                <Textarea name="message" defaultValue={databaseMessage} />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Gecikme ms">
                  <Input name="latencyMs" type="number" min="0" placeholder="5" />
                </Field>
                <Field label="Metadata JSON">
                  <Input name="metadataText" defaultValue={databaseMetadata} />
                </Field>
              </div>
              <SubmitButton>Sağlık kaydı ekle</SubmitButton>
            </form>
          </FormCard>
        </div>

        <FormCard title="Sağlık geçmişi" description="SystemHealthCheck kayıtları.">
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Servis</Th>
                <Th>Durum</Th>
                <Th>Mesaj</Th>
                <Th>Gecikme</Th>
                <Th>Tarih</Th>
              </tr>
            </thead>
            <tbody>
              {healthChecks.length ? (
                healthChecks.map((check) => (
                  <tr key={check.id}>
                    <Td>{check.service}</Td>
                    <Td><StatusPill tone={check.status === "healthy" ? "default" : check.status === "warning" ? "warning" : "danger"}>{check.status}</StatusPill></Td>
                    <Td>{check.message ?? "-"}</Td>
                    <Td>{check.latencyMs ? `${check.latencyMs} ms` : "-"}</Td>
                    <Td>{formatDateTime(check.checkedAt)}</Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={5} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>
      </div>
    </div>
  );
}
