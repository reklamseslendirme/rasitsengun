import { redirect } from "next/navigation";
import Link from "next/link";
import { Activity, CircleAlert, CircleCheck, Database, Eye, FileWarning, FileX, FolderSearch, HardDrive, RotateCcw, ShieldCheck } from "lucide-react";
import { testMailProviderConnectionAction } from "@/app/actions/mail-actions";
import { createSystemHealthCheckAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageUsers } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { getMailProviderStatus } from "@/lib/mail/provider";
import { getAIProviderSettings, hasStoredCredential } from "@/lib/ai/settings";
import { collectSystemHealth, type HealthStatus } from "@/lib/operations/system-health";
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

  const [healthChecks, aiSettings] = await Promise.all([
    db.systemHealthCheck.findMany({ orderBy: { checkedAt: "desc" }, take: 100 }),
    getAIProviderSettings()
  ]);
  const mailStatus = getMailProviderStatus();
  const operationChecks = await collectSystemHealth({
    database: db,
    mailStatus,
    aiStatus: {
      provider: aiSettings.provider,
      enabled: aiSettings.assistantEnabled,
      credentialConfigured: hasStoredCredential(aiSettings)
    }
  });
  const byId = new Map(operationChecks.map((check) => [check.id, check]));
  const database = byId.get("database");
  const storage = byId.get("local_storage");
  const backup = byId.get("backup");
  const restore = byId.get("restore_rehearsal");
  const risks = byId.get("operations_risk");
  const pathRepair = byId.get("storage_path_repair");
  const missingRemediation = byId.get("missing_documents_remediation");
  const observability = byId.get("observability");
  const rateLimit = byId.get("rate_limit");

  return (
    <div className="space-y-6">
      <PageHeader title="Sistem Sağlığı" description="Yerel veri, backup, restore ve provider operasyonlarının güvenli durum özeti." />
      <Feedback query={query} />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <DashboardCard title="Veritabanı" value={statusLabel(database?.status)} icon={Database} />
        <DashboardCard title="Local storage" value={statusLabel(storage?.status)} icon={HardDrive} />
        <DashboardCard title="Son backup" value={statusLabel(backup?.status)} icon={FolderSearch} />
        <DashboardCard title="Restore provası" value={statusLabel(restore?.status)} icon={RotateCcw} />
        <DashboardCard title="Operasyon riski" value={String(risks?.metric?.riskCount ?? 0)} icon={CircleAlert} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
        <DashboardCard title="Gözlemlenebilirlik" value={statusLabel(observability?.status)} icon={Activity} />
        <FormCard title="Gözlemlenebilirlik" description="Provider-neutral olay, alarm ve incident response durumu. Gerçek olay içeriği veya kişisel veri gösterilmez.">
          <div className="grid gap-3 text-sm text-muted-foreground md:grid-cols-3">
            <p>Provider: <strong className="text-foreground">{String(observability?.metric?.provider ?? "noop")}</strong></p>
            <p>Alert rules: <strong className="text-foreground">{String(observability?.metric?.alertRules ?? 0)}</strong></p>
            <p>External alert delivery: <strong className="text-foreground">{observability?.metric?.externalDelivery ? "aktif" : "aktif değil"}</strong></p>
          </div>
          <div className="mt-4 flex flex-wrap gap-3 text-sm">
            <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/admin/sistem-sagligi">
              Dry-run sonucu sistem kontrollerinde
            </Link>
            <span>Runbook: <code>docs/37-monitoring-ve-incident-response.md</code></span>
          </div>
        </FormCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
        <DashboardCard title="Rate limiting" value={statusLabel(rateLimit?.status)} icon={ShieldCheck} />
        <FormCard title="Rate limiting" description="Provider-neutral abuse koruması durumu. Ham IP, e-posta, telefon veya rate-limit key gösterilmez.">
          <div className="grid gap-3 text-sm text-muted-foreground md:grid-cols-3">
            <p>Provider: <strong className="text-foreground">{String(rateLimit?.metric?.provider ?? "memory")}</strong></p>
            <p>Policy sayısı: <strong className="text-foreground">{String(rateLimit?.metric?.policyCount ?? 0)}</strong></p>
            <p>Dağıtık: <strong className="text-foreground">{rateLimit?.metric?.distributed ? "evet" : "hayır"}</strong></p>
            <p>Dry-run: <strong className="text-foreground">{rateLimit?.metric?.dryRun ? "aktif" : "kapalı"}</strong></p>
            <p>Proxy trust: <strong className="text-foreground">{rateLimit?.metric?.trustProxy ? "aktif" : "kapalı"}</strong></p>
            <p>Production hazırlık: <strong className="text-foreground">{rateLimit?.metric?.productionReady ? "hazır" : "yapılandırma gerekli"}</strong></p>
          </div>
          <div className="mt-4 text-sm text-muted-foreground">
            Runbook: <code>docs/41-rate-limit-ve-abuse-response.md</code>
          </div>
        </FormCard>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DashboardCard title="Sağlıklı belge path" value={String(pathRepair?.metric?.healthy ?? 0)} icon={CircleCheck} />
        <DashboardCard title="Problemli belge path" value={String(pathRepair?.metric?.problematic ?? 0)} icon={FileWarning} />
        <DashboardCard title="Manuel inceleme" value={String(pathRepair?.metric?.manualReview ?? 0)} icon={Eye} />
        <DashboardCard title="Eksik fiziksel dosya" value={String(pathRepair?.metric?.physicalMissing ?? 0)} icon={FileX} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <DashboardCard title="Kesin kurtarılabilir" value={String(missingRemediation?.metric?.recoverableExact ?? 0)} icon={CircleCheck} />
        <DashboardCard title="Aday dosya" value={String(missingRemediation?.metric?.recoverableCandidate ?? 0)} icon={FolderSearch} />
        <DashboardCard title="Demo stale kayıt" value={String(missingRemediation?.metric?.demoStaleRecord ?? 0)} icon={FileWarning} />
        <DashboardCard title="Manuel yeniden yükleme" value={String(missingRemediation?.metric?.manualFileRequired ?? 0)} icon={FileX} />
        <DashboardCard title="Çözülemeyen" value={String(missingRemediation?.metric?.unresolved ?? 0)} icon={CircleAlert} />
      </div>

      <FormCard title="Operasyon kontrolleri" description="Kontroller birbirinden izole çalışır; bir hata tüm ekranı durdurmaz.">
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Kontrol</Th>
              <Th>Durum</Th>
              <Th>Açıklama</Th>
              <Th>Güvenli metric</Th>
              <Th>Kontrol zamanı</Th>
            </tr>
          </thead>
          <tbody>
            {operationChecks.map((check) => (
              <tr key={check.id}>
                <Td><span className="font-medium">{check.title}</span></Td>
                <Td><StatusPill tone={statusTone(check.status)}>{statusLabel(check.status)}</StatusPill></Td>
                <Td>{check.description}</Td>
                <Td><span className="block max-w-sm break-words text-xs text-muted-foreground">{metricLabel(check.metric)}</span></Td>
                <Td>{formatDateTime(new Date(check.checkedAt))}</Td>
              </tr>
            ))}
          </tbody>
        </ResponsiveTable>
      </FormCard>

      <div className="grid gap-6 xl:grid-cols-2">
        <FormCard title="E-posta provider testi" description={mailStatus.effectiveProvider === "SMTP" ? "SMTP bağlantısı doğrulanır; test maili gönderilmez." : "E-posta provider yapılandırılmamış; mock mod aktif."}>
          <div className="space-y-4 text-sm text-muted-foreground">
            <p>Aktif provider: <strong className="text-foreground">{mailStatus.effectiveProvider}</strong></p>
            <div className="grid gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs md:grid-cols-2">
              <p>SMTP yapılandırma: <strong className="text-foreground">{mailStatus.smtpConfigured ? "var" : "eksik"}</strong></p>
              <p>TLS gereksinimi: <strong className="text-foreground">{mailStatus.mailTlsRequired ? "aktif" : "bekliyor"}</strong></p>
              <p>Recipient guard: <strong className="text-foreground">{mailStatus.recipientGuard}</strong></p>
              <p>Mailpit kabulü: <strong className="text-foreground">{mailStatus.disposableAcceptancePassed ? "geçti" : "bekliyor"}</strong></p>
              <p>SPF/DKIM/DMARC: <strong className="text-foreground">bekliyor</strong></p>
              <p>Delivery/bounce: <strong className="text-foreground">bekliyor</strong></p>
            </div>
            {session.role === "SUPER_ADMIN" ? (
              <form action={testMailProviderConnectionAction}>
                <SubmitButton>E-posta bağlantısını test et</SubmitButton>
              </form>
            ) : (
              <p>Bağlantı testi yalnızca SUPER_ADMIN tarafından çalıştırılabilir.</p>
            )}
          </div>
        </FormCard>

        <FormCard title="Manuel sağlık kaydı" description="Gerektiğinde güvenli servis durumu kaydı ekleyin.">
          <form action={createSystemHealthCheckAction} className="grid gap-4">
            <input type="hidden" name="returnPath" value="/admin/sistem-sagligi" />
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Servis"><Input name="service" defaultValue="database" required /></Field>
              <Field label="Durum">
                <Select name="status" defaultValue={database?.status === "healthy" ? "healthy" : "warning"}>
                  <option value="healthy">Sağlıklı</option>
                  <option value="warning">Uyarı</option>
                  <option value="down">Kesinti</option>
                </Select>
              </Field>
            </div>
            <Field label="Mesaj"><Textarea name="message" defaultValue={database?.description ?? "Kontrol edilmedi."} /></Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Gecikme ms"><Input name="latencyMs" type="number" min="0" /></Field>
              <Field label="Metadata JSON"><Input name="metadataText" defaultValue={JSON.stringify({ source: "operations-health" })} /></Field>
            </div>
            <SubmitButton>Sağlık kaydı ekle</SubmitButton>
          </form>
        </FormCard>
      </div>

      <FormCard title="Sağlık geçmişi" description="Manuel SystemHealthCheck kayıtları.">
        <ResponsiveTable>
          <thead><tr><Th>Servis</Th><Th>Durum</Th><Th>Mesaj</Th><Th>Gecikme</Th><Th>Tarih</Th></tr></thead>
          <tbody>
            {healthChecks.length ? healthChecks.map((check) => (
              <tr key={check.id}>
                <Td>{check.service}</Td>
                <Td><StatusPill tone={check.status === "healthy" ? "default" : check.status === "warning" ? "warning" : "danger"}>{check.status}</StatusPill></Td>
                <Td>{check.message ?? "-"}</Td>
                <Td>{check.latencyMs ? `${check.latencyMs} ms` : "-"}</Td>
                <Td>{formatDateTime(check.checkedAt)}</Td>
              </tr>
            )) : <EmptyRow colSpan={5} />}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function statusLabel(status?: HealthStatus) {
  const labels: Record<HealthStatus, string> = {
    healthy: "Sağlıklı",
    warning: "Uyarı",
    critical: "Kritik",
    not_configured: "Yapılandırılmadı",
    not_checked: "Kontrol edilmedi"
  };
  return status ? labels[status] : labels.not_checked;
}

function statusTone(status: HealthStatus) {
  if (status === "healthy") return "default" as const;
  if (status === "warning") return "warning" as const;
  if (status === "critical") return "danger" as const;
  return "muted" as const;
}

function metricLabel(metric?: Record<string, string | number | boolean | null>) {
  if (!metric || !Object.keys(metric).length) return "-";
  return Object.entries(metric).map(([key, value]) => `${key}: ${String(value)}`).join(" · ");
}
