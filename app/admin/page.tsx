import { Activity, Bell, Bot, BriefcaseBusiness, CalendarCheck, CheckCircle2, ClipboardList, FileText, Gavel, MessageSquareText, Users } from "lucide-react";
import { DashboardCard } from "@/components/admin/dashboard-card";
import { DataTable } from "@/components/admin/data-table";
import { StatusBadge } from "@/components/admin/status-badge";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import { db } from "@/lib/db/prisma";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

async function getDashboardData() {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [
      leads,
      appointments,
      documents,
      cases,
      aiConversations,
      pendingTasks,
      overdueTasks,
      upcomingHearings,
      unreadNotifications,
      monthlyLeads,
      totalLeads,
      appointmentConvertedLeads,
      clientConvertedLeads,
      healthChecks,
      recentLogs
    ] = await Promise.all([
      db.lead.count({ where: { status: { in: ["new", "reviewing"] } } }),
      db.appointment.count({ where: { status: "PENDING" } }),
      db.document.count({ where: { isActive: true, uploadedAt: { gte: monthStart } } }),
      db.clientCase.count({ where: { isActive: true, status: { not: "CLOSED" } } }),
      db.aIConversation.count({ where: { status: "open" } }),
      db.task.count({ where: { status: { in: ["open", "in_progress"] } } }),
      db.task.count({ where: { status: { in: ["open", "in_progress"] }, dueDate: { lt: now } } }),
      db.hearing.count({ where: { hearingDate: { gte: now }, status: { in: ["scheduled", "postponed"] } } }),
      db.notification.count({ where: { readAt: null, isArchived: false } }),
      db.lead.count({ where: { createdAt: { gte: monthStart } } }),
      db.lead.count(),
      db.lead.count({ where: { convertedAppointmentId: { not: null } } }),
      db.lead.count({ where: { convertedClientId: { not: null } } }),
      db.systemHealthCheck.findMany({ orderBy: { checkedAt: "desc" }, take: 8 }),
      db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { actor: { select: { name: true, email: true } } } })
    ]);

    const appointmentConversionRate = totalLeads ? Math.round((appointmentConvertedLeads / totalLeads) * 100) : 0;
    const clientConversionRate = totalLeads ? Math.round((clientConvertedLeads / totalLeads) * 100) : 0;
    const systemHealth = healthChecks.some((check) => check.status === "down")
      ? "Riskli"
      : healthChecks.some((check) => check.status === "warning")
        ? "Uyarı"
        : "Sağlıklı";

    return {
      leads,
      appointments,
      documents,
      cases,
      aiConversations,
      pendingTasks,
      overdueTasks,
      upcomingHearings,
      unreadNotifications,
      monthlyLeads,
      appointmentConversionRate,
      clientConversionRate,
      systemHealth,
      recentLogs
    };
  } catch {
    return {
      leads: 0,
      appointments: 0,
      documents: 0,
      cases: 0,
      aiConversations: 0,
      pendingTasks: 0,
      overdueTasks: 0,
      upcomingHearings: 0,
      unreadNotifications: 0,
      monthlyLeads: 0,
      appointmentConversionRate: 0,
      clientConversionRate: 0,
      systemHealth: "Bilinmiyor",
      recentLogs: []
    };
  }
}

export default async function AdminDashboardPage() {
  await requireAdminSession("/admin");

  const data = await getDashboardData();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">CRM çekirdeğindeki yeni talepler, görevler, randevular, dosyalar, belgeler ve aktiviteler.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <DashboardCard title="Yeni ön görüşmeler" value={data.leads} icon={MessageSquareText} />
        <DashboardCard title="Bekleyen randevular" value={data.appointments} icon={CalendarCheck} />
        <DashboardCard title="Açık dosyalar" value={data.cases} icon={BriefcaseBusiness} />
        <DashboardCard title="Yeni belgeler" value={data.documents} icon={FileText} />
        <DashboardCard title="AI görüşmeleri" value={data.aiConversations} icon={Bot} />
        <DashboardCard title="Bekleyen görevler" value={data.pendingTasks} icon={ClipboardList} />
        <DashboardCard title="Geciken görevler" value={data.overdueTasks} icon={Activity} />
        <DashboardCard title="Yaklaşan duruşmalar" value={data.upcomingHearings} icon={Gavel} />
        <DashboardCard title="Yeni bildirimler" value={data.unreadNotifications} icon={Bell} />
        <DashboardCard title="Aylık lead" value={data.monthlyLeads} icon={MessageSquareText} />
        <DashboardCard title="Randevu dönüşüm oranı" value={`%${data.appointmentConversionRate}`} icon={CheckCircle2} />
        <DashboardCard title="Müvekkile dönüşüm oranı" value={`%${data.clientConversionRate}`} icon={Users} />
        <DashboardCard title="Aktif dosyalar" value={data.cases} icon={BriefcaseBusiness} />
        <DashboardCard title="Sistem sağlığı" value={data.systemHealth} icon={Activity} />
      </div>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Son aktiviteler</h2>
        <DataTable
          columns={["Aksiyon", "Varlık", "Kullanıcı", "Tarih"]}
          rows={data.recentLogs.map((log) => [
            log.action,
            <StatusBadge key={log.id} status={log.entityType} />,
            log.actor?.name ?? log.actor?.email ?? "-",
            formatDate(log.createdAt)
          ])}
        />
      </section>
    </div>
  );
}
