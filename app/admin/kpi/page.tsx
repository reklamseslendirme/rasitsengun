import { redirect } from "next/navigation";
import { AppointmentStatus, CaseStatus } from "@prisma/client";
import { Activity, Bell, BriefcaseBusiness, CalendarDays, CheckCircle2, ClipboardList, FileText, MessageSquareText, Users } from "lucide-react";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { getConversionFunnelMetrics } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { DashboardCard } from "@/components/admin/dashboard-card";
import { EmptyRow, FormCard, PageHeader, ResponsiveTable, StatusPill, Td, Th, formatDateTime } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

export default async function KpiAdminPage() {
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [
    monthlyLeads,
    totalLeads,
    appointmentConvertedLeads,
    clientConvertedLeads,
    pendingAppointments,
    pendingTasks,
    overdueTasks,
    upcomingHearings,
    unreadNotifications,
    activeCases,
    newDocuments,
    healthChecks,
    recentActivities,
    funnelMetrics
  ] = await Promise.all([
    db.lead.count({ where: { createdAt: { gte: monthStart } } }),
    db.lead.count(),
    db.lead.count({ where: { convertedAppointmentId: { not: null } } }),
    db.lead.count({ where: { convertedClientId: { not: null } } }),
    db.appointment.count({ where: { status: AppointmentStatus.PENDING } }),
    db.task.count({ where: { status: { in: ["open", "in_progress"] } } }),
    db.task.count({ where: { status: { in: ["open", "in_progress"] }, dueDate: { lt: now } } }),
    db.hearing.count({ where: { hearingDate: { gte: now }, status: { in: ["scheduled", "postponed"] } } }),
    db.notification.count({ where: { readAt: null, isArchived: false } }),
    db.clientCase.count({ where: { isActive: true, status: { not: CaseStatus.CLOSED } } }),
    db.document.count({ where: { uploadedAt: { gte: monthStart }, isActive: true } }),
    db.systemHealthCheck.findMany({ orderBy: { checkedAt: "desc" }, take: 8 }),
    db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { actor: { select: { name: true, email: true } } } }),
    getConversionFunnelMetrics()
  ]);

  const appointmentRate = totalLeads ? Math.round((appointmentConvertedLeads / totalLeads) * 100) : 0;
  const clientRate = totalLeads ? Math.round((clientConvertedLeads / totalLeads) * 100) : 0;
  const systemHealth = healthChecks.some((check) => check.status === "down")
    ? "Riskli"
    : healthChecks.some((check) => check.status === "warning")
      ? "Uyarı"
      : "Sağlıklı";

  return (
    <div className="space-y-6">
      <PageHeader title="KPI Dashboard" description="CRM çekirdeği, görevler, duruşmalar ve sistem sağlığı için operasyon görünümü." />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <DashboardCard title="Bekleyen görevler" value={pendingTasks} icon={ClipboardList} />
        <DashboardCard title="Geciken görevler" value={overdueTasks} icon={Activity} />
        <DashboardCard title="Yaklaşan duruşmalar" value={upcomingHearings} icon={CalendarDays} />
        <DashboardCard title="Yeni bildirimler" value={unreadNotifications} icon={Bell} />
        <DashboardCard title="Aylık lead" value={monthlyLeads} icon={MessageSquareText} />
        <DashboardCard title="Randevu dönüşüm oranı" value={`%${appointmentRate}`} icon={CheckCircle2} />
        <DashboardCard title="Müvekkile dönüşüm oranı" value={`%${clientRate}`} icon={Users} />
        <DashboardCard title="Aktif dosyalar" value={activeCases} icon={BriefcaseBusiness} />
        <DashboardCard title="Sistem sağlığı" value={systemHealth} icon={FileText} />
        <DashboardCard title="Bekleyen randevular" value={pendingAppointments} icon={CalendarDays} />
        <DashboardCard title="Yeni belgeler" value={newDocuments} icon={FileText} />
      </div>

      <FormCard title="Dönüşüm hunisi" description="Landing Page → AI Görüşmesi → Lead → Randevu → Müvekkil → Aktif Dosya akışı.">
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Aşama</Th>
              <Th>Kayıt</Th>
              <Th>Önceki aşamaya oran</Th>
            </tr>
          </thead>
          <tbody>
            {funnelMetrics.map((stage) => (
              <tr key={stage.key}>
                <Td>{stage.label}</Td>
                <Td>{stage.value}</Td>
                <Td>%{stage.rate}</Td>
              </tr>
            ))}
          </tbody>
        </ResponsiveTable>
      </FormCard>

      <div className="grid gap-6 xl:grid-cols-2">
        <FormCard title="Sistem sağlığı" description="Son sistem sağlık kayıtları.">
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Servis</Th>
                <Th>Durum</Th>
                <Th>Mesaj</Th>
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
                    <Td>{formatDateTime(check.checkedAt)}</Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={4} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>

        <FormCard title="Son aktiviteler" description="AuditLog üzerinden son admin hareketleri.">
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Aksiyon</Th>
                <Th>Varlık</Th>
                <Th>Kullanıcı</Th>
                <Th>Tarih</Th>
              </tr>
            </thead>
            <tbody>
              {recentActivities.length ? (
                recentActivities.map((log) => (
                  <tr key={log.id}>
                    <Td>{log.action}</Td>
                    <Td>{log.entityType}</Td>
                    <Td>{log.actor?.name ?? log.actor?.email ?? "-"}</Td>
                    <Td>{formatDateTime(log.createdAt)}</Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={4} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>
      </div>
    </div>
  );
}
