import Link from "next/link";
import type React from "react";
import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  ArrowRight,
  Bot,
  BriefcaseBusiness,
  CalendarCheck,
  ClipboardList,
  FileText,
  Gavel,
  ListChecks,
  MessageSquareText,
  PlusCircle,
  Sparkles,
  Users
} from "lucide-react";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { canReadEditorialReviewCenter } from "@/lib/editorial/review-center-query-service";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

type KpiCard = {
  title: string;
  value: number;
  description: string;
  href: string;
  icon: LucideIcon;
  tone: string;
};

type QuickAction = {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
};

const pendingTaskStatuses = ["open", "in_progress"];

async function getDashboardData(role: Awaited<ReturnType<typeof requireAdminSession>>["role"], userId: string) {
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const canViewOperations = canManageCases(role);

  if (!canViewOperations) {
    return emptyDashboardData({ now, canViewOperations });
  }

  const leadScope = role === "LAWYER" ? { assignedUserId: userId } : {};
  const appointmentScope = role === "LAWYER" ? { assignedLawyerId: userId } : {};
  const caseScope = role === "LAWYER" ? { assignedLawyerId: userId } : {};
  const hearingScope = role === "LAWYER" ? { clientCase: { assignedLawyerId: userId } } : {};
  const documentScope = role === "LAWYER"
    ? { OR: [{ clientCase: { assignedLawyerId: userId } }, { lead: { assignedUserId: userId } }] }
    : {};
  const taskScope = role === "LAWYER"
    ? {
        OR: [
          { assignedUserId: userId },
          { clientCase: { assignedLawyerId: userId } },
          { lead: { assignedUserId: userId } },
          { appointment: { assignedLawyerId: userId } }
        ]
      }
    : {};

  try {
    const [
      newLeads,
      pendingAppointments,
      activeCases,
      upcomingHearings,
      overdueTasks,
      newDocuments,
      todayAppointments,
      todayHearings,
      dueTodayTasks,
      nearestHearings,
      urgentTasks,
      recentLeads
    ] = await Promise.all([
      db.lead.count({ where: { ...leadScope, status: { in: ["new", "reviewing"] } } }),
      db.appointment.count({ where: { ...appointmentScope, status: "PENDING" } }),
      db.clientCase.count({ where: { ...caseScope, isActive: true, status: { not: "CLOSED" } } }),
      db.hearing.count({ where: { ...hearingScope, hearingDate: { gte: now }, status: { in: ["scheduled", "postponed"] } } }),
      db.task.count({ where: { ...taskScope, status: { in: pendingTaskStatuses }, dueDate: { lt: now } } }),
      db.document.count({ where: { ...documentScope, isActive: true, uploadedAt: { gte: monthStart } } }),
      db.appointment.findMany({
        where: { ...appointmentScope, preferredDate: { gte: todayStart, lt: tomorrowStart } },
        orderBy: [{ preferredDate: "asc" }, { preferredTime: "asc" }],
        take: 5
      }),
      db.hearing.findMany({
        where: { ...hearingScope, hearingDate: { gte: todayStart, lt: tomorrowStart }, status: { in: ["scheduled", "postponed"] } },
        orderBy: [{ hearingDate: "asc" }, { hearingTime: "asc" }],
        take: 5
      }),
      db.task.findMany({
        where: { ...taskScope, status: { in: pendingTaskStatuses }, dueDate: { gte: todayStart, lt: tomorrowStart } },
        orderBy: [{ dueDate: "asc" }, { priority: "asc" }],
        take: 5
      }),
      db.hearing.findMany({
        where: { ...hearingScope, hearingDate: { gte: now }, status: { in: ["scheduled", "postponed"] } },
        orderBy: [{ hearingDate: "asc" }, { hearingTime: "asc" }],
        take: 5
      }),
      db.task.findMany({
        where: { ...taskScope, status: { in: pendingTaskStatuses } },
        orderBy: [{ dueDate: "asc" }, { priority: "asc" }, { updatedAt: "desc" }],
        take: 5
      }),
      db.lead.findMany({
        where: { ...leadScope },
        orderBy: { createdAt: "desc" },
        take: 5
      })
    ]);

    return {
      canViewOperations,
      lastUpdated: now,
      newLeads,
      pendingAppointments,
      activeCases,
      upcomingHearings,
      overdueTasks,
      newDocuments,
      todayAppointments,
      todayHearings,
      dueTodayTasks,
      nearestHearings,
      urgentTasks,
      recentLeads
    };
  } catch {
    return emptyDashboardData({ now, canViewOperations });
  }
}

export default async function AdminDashboardPage() {
  const session = await requireAdminSession("/admin");
  const canViewEditorialQueue = canReadEditorialReviewCenter(session.role);
  const [data, editorialPending] = await Promise.all([
    getDashboardData(session.role, session.sub),
    canViewEditorialQueue ? db.editorialItem.count({ where: { workflowStatus: "IN_REVIEW" } }).catch(() => 0) : Promise.resolve(0)
  ]);
  const todayWorkCount = data.todayAppointments.length + data.todayHearings.length + data.dueTodayTasks.length;
  const kpiCards: KpiCard[] = [
    {
      title: "Yeni ön görüşmeler",
      value: data.newLeads,
      description: "İnceleme bekleyen yeni talepler",
      href: "/admin/leads",
      icon: MessageSquareText,
      tone: "bg-sky-50 text-sky-700 ring-sky-100"
    },
    {
      title: "Bekleyen randevular",
      value: data.pendingAppointments,
      description: "Onay veya planlama bekleyenler",
      href: "/admin/randevular",
      icon: CalendarCheck,
      tone: "bg-emerald-50 text-emerald-700 ring-emerald-100"
    },
    {
      title: "Aktif dosyalar",
      value: data.activeCases,
      description: "Kapanmamış aktif müvekkil dosyaları",
      href: "/admin/dosyalar",
      icon: BriefcaseBusiness,
      tone: "bg-bronze-50 text-bronze-800 ring-bronze-100"
    },
    {
      title: "Yaklaşan duruşmalar",
      value: data.upcomingHearings,
      description: "Takvimde bekleyen duruşmalar",
      href: "/admin/durusmalar",
      icon: Gavel,
      tone: "bg-violet-50 text-violet-700 ring-violet-100"
    },
    {
      title: "Geciken görevler",
      value: data.overdueTasks,
      description: "Son tarihi geçmiş açık görevler",
      href: "/admin/gorevler",
      icon: AlertCircle,
      tone: "bg-rose-50 text-rose-700 ring-rose-100"
    },
    {
      title: "Yeni belgeler",
      value: data.newDocuments,
      description: "Bu ay yüklenen aktif belgeler",
      href: "/admin/belgeler",
      icon: FileText,
      tone: "bg-slate-100 text-slate-700 ring-slate-200"
    },
    {
      title: "İçerik inceleme kuyruğu",
      value: editorialPending,
      description: "Avukat onayı bekleyen editoryal içerikler",
      href: "/admin/icerik-onay-merkezi",
      icon: ListChecks,
      tone: "bg-amber-50 text-amber-800 ring-amber-100"
    }
  ];
  const quickActions: QuickAction[] = data.canViewOperations ? [
    { title: "Ön görüşmeleri aç", description: "Yeni talepleri incele", href: "/admin/leads", icon: MessageSquareText },
    { title: "Yeni randevu oluştur", description: "Randevu akışına git", href: "/admin/randevular", icon: PlusCircle },
    { title: "Müvekkilleri aç", description: "Müvekkil kayıtları", href: "/admin/muvekkiller", icon: Users },
    { title: "Dosyaları aç", description: "Aktif dosya yönetimi", href: "/admin/dosyalar", icon: BriefcaseBusiness },
    { title: "Görevleri aç", description: "Operasyon takibi", href: "/admin/gorevler", icon: ClipboardList },
    { title: "AI görüşmelerini aç", description: "Ön görüşme kayıtları", href: "/admin/ai-gorusmeleri", icon: Bot }
  ] : [];

  return (
    <div className="space-y-6">
      <WelcomePanel
        todayWorkCount={todayWorkCount}
        pendingAppointments={data.pendingAppointments}
        overdueTasks={data.overdueTasks}
        lastUpdated={data.lastUpdated}
        canViewOperations={data.canViewOperations}
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {kpiCards.map((card) => (
          <KpiCardLink key={card.title} card={card} disabled={!data.canViewOperations} />
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <OperationsPanel title="Bugün" description="Günün randevu, duruşma ve görev takibi.">
          <CompactList
            title="Bugünkü randevular"
            emptyText="Bugün için kayıtlı randevu bulunmuyor."
            items={data.todayAppointments.map((appointment) => ({
              title: appointment.legalCategory,
              meta: `${appointment.preferredTime} · ${appointmentStatusLabel(appointment.status)}`,
              href: "/admin/randevular",
              icon: CalendarCheck
            }))}
          />
          <CompactList
            title="Bugünkü duruşmalar"
            emptyText="Bugün için duruşma görünmüyor."
            items={data.todayHearings.map((hearing) => ({
              title: hearing.courtName ?? hearing.title,
              meta: `${hearing.hearingTime ?? "Saat belirtilmedi"} · ${hearingStatusLabel(hearing.status)}`,
              href: "/admin/durusmalar",
              icon: Gavel
            }))}
          />
          <CompactList
            title="Bugün son tarihli görevler"
            emptyText="Bugün son tarihi gelen açık görev yok."
            items={data.dueTodayTasks.map((task) => ({
              title: task.title,
              meta: `${taskPriorityLabel(task.priority)} · ${taskStatusLabel(task.status)}`,
              href: "/admin/gorevler",
              icon: ClipboardList
            }))}
          />
        </OperationsPanel>

        <OperationsPanel title="Yakın Takip" description="Öncelikli duruşma, görev ve ön görüşme akışı.">
          <CompactList
            title="En yakın 5 duruşma"
            emptyText="Yaklaşan duruşma kaydı yok."
            items={data.nearestHearings.map((hearing) => ({
              title: hearing.courtName ?? hearing.title,
              meta: `${formatDate(hearing.hearingDate)} · ${hearing.hearingTime ?? "Saat belirtilmedi"}`,
              href: "/admin/durusmalar",
              icon: Gavel
            }))}
          />
          <CompactList
            title="En acil 5 görev"
            emptyText="Açık acil görev bulunmuyor."
            items={data.urgentTasks.map((task) => ({
              title: task.title,
              meta: `${task.dueDate ? formatDate(task.dueDate) : "Son tarih yok"} · ${taskPriorityLabel(task.priority)}`,
              href: "/admin/gorevler",
              icon: ClipboardList
            }))}
          />
          <CompactList
            title="Son 5 ön görüşme"
            emptyText="Yeni ön görüşme kaydı yok."
            items={data.recentLeads.map((lead) => ({
              title: lead.category,
              meta: `${lead.city} · ${leadStatusLabel(lead.status)}`,
              href: "/admin/leads",
              icon: MessageSquareText
            }))}
          />
        </OperationsPanel>
      </section>

      <section className="rounded-lg border border-white/70 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-bronze-700">Hızlı aksiyonlar</p>
            <h2 className="mt-1 text-xl font-semibold text-foreground">Günlük işlem kısayolları</h2>
          </div>
          <p className="text-sm text-muted-foreground">Mevcut admin sayfalarına hızlı geçiş.</p>
        </div>
        {quickActions.length ? (
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {quickActions.map((action) => (
              <QuickActionLink key={action.href} action={action} />
            ))}
          </div>
        ) : (
          <EmptyState text="Bu rol için operasyon kısayolları sınırlandırılmıştır." />
        )}
      </section>
    </div>
  );
}

function WelcomePanel({
  todayWorkCount,
  pendingAppointments,
  overdueTasks,
  lastUpdated,
  canViewOperations
}: {
  todayWorkCount: number;
  pendingAppointments: number;
  overdueTasks: number;
  lastUpdated: Date;
  canViewOperations: boolean;
}) {
  const todayLabel = new Intl.DateTimeFormat("tr-TR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric"
  }).format(lastUpdated);
  const summary = canViewOperations
    ? `Bugün ${todayWorkCount} takip başlığı, ${pendingAppointments} bekleyen randevu ve ${overdueTasks} geciken görev izleniyor.`
    : "Bu rol için operasyon verileri sınırlandırılmıştır.";

  return (
    <section className="overflow-hidden rounded-lg border border-white/70 bg-white shadow-sm">
      <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-[1fr_320px]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-bronze-700">Operasyon kontrol merkezi</p>
          <h1 className="mt-2 text-2xl font-semibold text-foreground sm:text-3xl">Hoş geldiniz, Av. Raşit ŞENGÜN</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">{summary}</p>
        </div>
        <div className="grid gap-2 rounded-lg bg-secondary/70 p-4 text-sm">
          <InfoRow label="Bugün" value={todayLabel} />
          <InfoRow label="Son güncelleme" value={formatDateTime(lastUpdated)} />
        </div>
      </div>
    </section>
  );
}

function KpiCardLink({ card, disabled }: { card: KpiCard; disabled: boolean }) {
  const Icon = card.icon;
  const content = (
    <>
      <div className="flex items-start justify-between gap-4">
        <span className={`flex h-12 w-12 items-center justify-center rounded-lg ring-1 ${card.tone}`}>
          <Icon className="h-6 w-6" aria-hidden />
        </span>
        <ArrowRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-bronze-700" aria-hidden />
      </div>
      <div className="mt-5">
        <p className="text-4xl font-semibold text-foreground">{card.value}</p>
        <h2 className="mt-3 text-base font-semibold text-foreground">{card.title}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{card.description}</p>
      </div>
    </>
  );

  if (disabled) {
    return (
      <div className="min-h-44 rounded-lg border border-white/70 bg-white p-5 opacity-75 shadow-sm">
        {content}
      </div>
    );
  }

  return (
    <Link
      href={card.href}
      className="group min-h-44 rounded-lg border border-white/70 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bronze-700"
    >
      {content}
    </Link>
  );
}

function OperationsPanel({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-white/70 bg-white p-5 shadow-sm">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-bronze-700">Operasyon takibi</p>
        <h2 className="mt-1 text-xl font-semibold text-foreground">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="mt-5 grid min-w-0 gap-4">{children}</div>
    </section>
  );
}

function CompactList({
  title,
  items,
  emptyText
}: {
  title: string;
  items: Array<{ title: string; meta: string; href: string; icon: LucideIcon }>;
  emptyText: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border bg-secondary/40 p-4">
      <h3 className="font-semibold text-foreground">{title}</h3>
      {items.length ? (
        <div className="mt-3 grid gap-2">
          {items.map((item, index) => {
            const Icon = item.icon;
            return (
              <Link
                key={`${item.title}-${index}`}
                href={item.href}
                className="group flex min-h-11 items-center gap-3 rounded-lg bg-white px-3 py-2 text-sm shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bronze-700"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-bronze-50 text-bronze-800">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.meta}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-bronze-700" aria-hidden />
              </Link>
            );
          })}
        </div>
      ) : (
        <EmptyState text={emptyText} />
      )}
    </div>
  );
}

function QuickActionLink({ action }: { action: QuickAction }) {
  const Icon = action.icon;
  return (
    <Link
      href={action.href}
      className="group flex min-h-16 items-center gap-3 rounded-lg border bg-secondary/40 px-4 py-3 transition duration-200 hover:-translate-y-0.5 hover:bg-white hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bronze-700"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white text-bronze-800 shadow-sm">
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-foreground">{action.title}</span>
        <span className="block text-sm text-muted-foreground">{action.description}</span>
      </span>
      <ArrowRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-bronze-700" aria-hidden />
    </Link>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="mt-3 flex min-h-16 items-center gap-3 rounded-lg border border-dashed bg-white px-4 py-3 text-sm text-muted-foreground">
      <Sparkles className="h-4 w-4 shrink-0 text-bronze-700" aria-hidden />
      <span>{text}</span>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md bg-white px-3 py-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  );
}

function emptyDashboardData({ now, canViewOperations }: { now: Date; canViewOperations: boolean }) {
  return {
    canViewOperations,
    lastUpdated: now,
    newLeads: 0,
    pendingAppointments: 0,
    activeCases: 0,
    upcomingHearings: 0,
    overdueTasks: 0,
    newDocuments: 0,
    todayAppointments: [],
    todayHearings: [],
    dueTodayTasks: [],
    nearestHearings: [],
    urgentTasks: [],
    recentLeads: []
  };
}

function formatDateTime(value: Date) {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(value);
}

function appointmentStatusLabel(status: string) {
  const labels: Record<string, string> = {
    PENDING: "Onay bekliyor",
    APPROVED: "Onaylandı",
    REJECTED: "Reddedildi",
    COMPLETED: "Tamamlandı",
    CANCELLED: "İptal edildi"
  };
  return labels[status] ?? status;
}

function hearingStatusLabel(status: string) {
  const labels: Record<string, string> = {
    scheduled: "Planlandı",
    postponed: "Ertelendi",
    completed: "Tamamlandı",
    cancelled: "İptal edildi"
  };
  return labels[status] ?? status;
}

function taskStatusLabel(status: string) {
  const labels: Record<string, string> = {
    open: "Açık",
    in_progress: "İşlemde",
    done: "Tamamlandı"
  };
  return labels[status] ?? status;
}

function taskPriorityLabel(priority: string) {
  const labels: Record<string, string> = {
    low: "Düşük",
    normal: "Normal",
    high: "Yüksek",
    urgent: "Acil"
  };
  return labels[priority] ?? priority;
}

function leadStatusLabel(status: string) {
  const labels: Record<string, string> = {
    new: "Yeni",
    reviewing: "İncelemede",
    contacted: "Görüşüldü",
    converted: "Dönüştü",
    closed: "Kapandı"
  };
  return labels[status] ?? status;
}
