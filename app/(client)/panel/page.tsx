import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  ArrowRight,
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarCheck,
  CheckCircle2,
  Clock3,
  FileText,
  ShieldCheck
} from "lucide-react";
import { requireClientSession } from "@/lib/auth/client-guard";
import { db } from "@/lib/db/prisma";
import { ClientHeader } from "@/components/client/client-header";
import { formatDate } from "@/lib/utils";
import { safeClientActionPath } from "@/lib/auth/redirects";

export const dynamic = "force-dynamic";

type DashboardTile = {
  title: string;
  description: string;
  value: number | string;
  badge: string;
  href: string;
  icon: LucideIcon;
  accent: string;
};

type ActivityItem = {
  title: string;
  description: string;
  date: Date;
  href: string;
  icon: LucideIcon;
};

const caseStatusLabels: Record<string, string> = {
  INTAKE: "Ön inceleme",
  EVALUATION: "Değerlendirme",
  ACTIVE: "Aktif",
  WAITING_DOCUMENTS: "Belge bekleniyor",
  COURT_PROCESS: "Yargılama",
  CLOSED: "Kapandı"
};

const appointmentStatusLabels: Record<string, string> = {
  PENDING: "Onay bekliyor",
  APPROVED: "Onaylandı",
  REJECTED: "Reddedildi",
  COMPLETED: "Tamamlandı",
  CANCELLED: "İptal edildi"
};

export default async function ClientPanelPage() {
  const session = await requireClientSession("/panel");

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [cases, documents, appointments, notifications, aiConversations] = await Promise.all([
    db.clientCase.findMany({ where: { clientId: session.sub, isActive: true }, orderBy: { updatedAt: "desc" }, take: 6 }),
    db.document.findMany({ where: { clientId: session.sub, isActive: true }, orderBy: { uploadedAt: "desc" }, take: 6 }),
    db.appointment.findMany({ where: { clientId: session.sub, preferredDate: { gte: today } }, orderBy: { preferredDate: "asc" }, take: 6 }),
    db.notification.findMany({ where: { userId: session.sub, isArchived: false }, orderBy: { createdAt: "desc" }, take: 6 }),
    db.aIConversation.findMany({ where: { userId: session.sub }, orderBy: { updatedAt: "desc" }, take: 6 })
  ]);

  const unreadNotifications = notifications.filter((notification) => !notification.readAt).length;
  const pendingAppointments = appointments.filter((appointment) => appointment.status === "PENDING").length;
  const waitingDocumentCases = cases.filter((clientCase) => clientCase.status === "WAITING_DOCUMENTS").length;
  const remainingTasks = unreadNotifications + pendingAppointments + waitingDocumentCases;

  const dashboardTiles: DashboardTile[] = [
    {
      title: "Dosyalarım",
      description: "Aktif dosyalarınızı ve süreç durumlarını takip edin.",
      value: cases.length,
      badge: cases.length ? `${cases.length} aktif kayıt` : "Süreç açılınca görünür",
      href: "/panel/dosyalarim",
      icon: BriefcaseBusiness,
      accent: "bg-bronze-50 text-bronze-800 ring-bronze-100"
    },
    {
      title: "Belgelerim",
      description: "Yüklenen evrakları ve belge geçmişinizi görüntüleyin.",
      value: documents.length,
      badge: documents.length ? "Güncel arşiv" : "Belge bekleniyor",
      href: "/panel/belgelerim",
      icon: FileText,
      accent: "bg-sky-50 text-sky-700 ring-sky-100"
    },
    {
      title: "Yaklaşan Randevularım",
      description: "Planlanan görüşmelerinizi ve onay durumunu izleyin.",
      value: appointments.length,
      badge: pendingAppointments ? `${pendingAppointments} onay bekliyor` : "Takvim sakin",
      href: "/panel/randevularim",
      icon: CalendarCheck,
      accent: "bg-emerald-50 text-emerald-700 ring-emerald-100"
    },
    {
      title: "AI Ön Görüşmelerim",
      description: "Ön görüşme asistanındaki son kayıtlarınızı takip edin.",
      value: aiConversations.length,
      badge: aiConversations.length ? "Ön bilgi mevcut" : "Yeni görüşme başlatılabilir",
      href: "/ai-asistan",
      icon: Bot,
      accent: "bg-violet-50 text-violet-700 ring-violet-100"
    },
    {
      title: "Bildirimlerim",
      description: "Ofisten gelen bilgilendirme ve hatırlatmaları görün.",
      value: unreadNotifications,
      badge: unreadNotifications ? `${unreadNotifications} okunmamış` : "Okunmamış yok",
      href: "/panel/bildirimlerim",
      icon: Bell,
      accent: "bg-rose-50 text-rose-700 ring-rose-100"
    },
    {
      title: "Son İşlemler",
      description: "Panelinizdeki en yeni hareketlerin kısa özeti.",
      value: buildRecentActivities(cases, documents, appointments, notifications, aiConversations).length,
      badge: "Canlı özet",
      href: "#son-islemler",
      icon: Activity,
      accent: "bg-slate-100 text-slate-700 ring-slate-200"
    }
  ];

  const recentActivities = buildRecentActivities(cases, documents, appointments, notifications, aiConversations);

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-6 sm:py-8">
        <WelcomePanel
          name={session.name}
          remainingTasks={remainingTasks}
          pendingAppointments={pendingAppointments}
          unreadNotifications={unreadNotifications}
          waitingDocumentCases={waitingDocumentCases}
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {dashboardTiles.map((tile) => (
            <DashboardTileCard key={tile.title} tile={tile} />
          ))}
        </div>

        <section id="son-islemler" className="rounded-lg border border-white/70 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-bronze-700">Güncel hareketler</p>
              <h2 className="mt-1 text-xl font-semibold text-foreground">Son İşlemler</h2>
              <p className="text-sm text-muted-foreground">Dosya, belge, randevu, bildirim ve ön görüşme kayıtlarınız tek akışta özetlenir.</p>
            </div>
            <span className="inline-flex w-fit items-center gap-2 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground">
              <Clock3 className="h-3.5 w-3.5" aria-hidden />
              {formatDate(new Date())}
            </span>
          </div>

          {recentActivities.length ? (
            <div className="mt-5 grid gap-3">
              {recentActivities.map((item) => (
                <Link
                  key={`${item.title}-${item.date.toISOString()}`}
                  href={item.href}
                  className="group flex items-start gap-3 rounded-lg border bg-secondary/40 p-4 transition duration-200 hover:-translate-y-0.5 hover:bg-white hover:shadow-sm"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white text-bronze-700 shadow-sm">
                    <item.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{item.title}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{item.description}</span>
                    <span className="mt-2 block text-xs text-muted-foreground">{formatDate(item.date)}</span>
                  </span>
                  <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-bronze-700" aria-hidden />
                </Link>
              ))}
            </div>
          ) : (
            <EmptyActivityCard />
          )}
        </section>
      </section>
    </main>
  );
}

function WelcomePanel({
  name,
  remainingTasks,
  pendingAppointments,
  unreadNotifications,
  waitingDocumentCases
}: {
  name?: string | null;
  remainingTasks: number;
  pendingAppointments: number;
  unreadNotifications: number;
  waitingDocumentCases: number;
}) {
  const todayLabel = new Intl.DateTimeFormat("tr-TR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric"
  }).format(new Date());

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="rounded-lg border border-white/70 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-bronze-700">Müvekkil paneli</p>
            <h1 className="mt-2 text-2xl font-semibold text-foreground sm:text-3xl">
              Hoş geldiniz{name ? `, ${name}` : ""}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              Dosyalarınız, belgeleriniz, randevularınız ve ofisten gelen bilgilendirmeler tek ekranda özetlenir.
            </p>
          </div>
          <span className="inline-flex w-fit items-center gap-2 rounded-full bg-secondary px-3 py-2 text-xs font-medium text-muted-foreground">
            <CalendarCheck className="h-4 w-4 text-bronze-700" aria-hidden />
            {todayLabel}
          </span>
        </div>
      </div>

      <div className="rounded-lg border border-bronze-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Kalan işlemler</p>
            <p className="mt-2 text-4xl font-semibold text-foreground">{remainingTasks}</p>
          </div>
          <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-bronze-50 text-bronze-800 ring-1 ring-bronze-100">
            <ShieldCheck className="h-6 w-6" aria-hidden />
          </span>
        </div>
        <div className="mt-4 grid gap-2 text-sm text-muted-foreground">
          <SummaryLine label="Onay bekleyen randevu" value={pendingAppointments} />
          <SummaryLine label="Okunmamış bildirim" value={unreadNotifications} />
          <SummaryLine label="Belge bekleyen dosya" value={waitingDocumentCases} />
        </div>
      </div>
    </div>
  );
}

function SummaryLine({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/70 px-3 py-2">
      <span>{label}</span>
      <span className="font-semibold text-foreground">{value}</span>
    </div>
  );
}

function DashboardTileCard({ tile }: { tile: DashboardTile }) {
  const Icon = tile.icon;

  return (
    <Link
      href={tile.href}
      className="group flex min-h-48 flex-col justify-between rounded-lg border border-white/70 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:scale-[1.01] hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-4">
        <span className={`flex h-14 w-14 items-center justify-center rounded-lg ring-1 ${tile.accent}`}>
          <Icon className="h-7 w-7" aria-hidden />
        </span>
        <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground">{tile.badge}</span>
      </div>
      <div className="mt-6">
        <div className="flex items-end justify-between gap-4">
          <h2 className="text-lg font-semibold text-foreground">{tile.title}</h2>
          <span className="text-3xl font-semibold text-foreground">{tile.value}</span>
        </div>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{tile.description}</p>
      </div>
      <div className="mt-5 flex items-center gap-2 text-sm font-medium text-bronze-800 opacity-90 transition group-hover:opacity-100">
        Aç
        <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
      </div>
    </Link>
  );
}

function EmptyActivityCard() {
  return (
    <div className="mt-5 rounded-lg border border-dashed bg-secondary/40 p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-white text-bronze-700 shadow-sm">
          <CheckCircle2 className="h-6 w-6" aria-hidden />
        </span>
        <div>
          <h3 className="font-semibold text-foreground">Paneliniz hazır</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Yeni dosya, belge, randevu veya bildirim oluştuğunda burada güvenli bir işlem akışı olarak görünecek.
          </p>
        </div>
      </div>
    </div>
  );
}

function buildRecentActivities(
  cases: Array<{ title: string; status: string; updatedAt: Date }>,
  documents: Array<{ fileName: string; documentType: string; uploadedAt: Date }>,
  appointments: Array<{ legalCategory: string; status: string; preferredDate: Date }>,
  notifications: Array<{ title: string; body: string; actionUrl: string | null; createdAt: Date }>,
  aiConversations: Array<{ category: string; status: string; updatedAt: Date }>
) {
  const activities: ActivityItem[] = [
    ...cases.slice(0, 3).map((clientCase) => ({
      title: clientCase.title,
      description: `Dosya durumu: ${caseStatusLabels[clientCase.status] ?? clientCase.status}`,
      date: clientCase.updatedAt,
      href: "/panel/dosyalarim",
      icon: BriefcaseBusiness
    })),
    ...documents.slice(0, 3).map((document) => ({
      title: document.fileName,
      description: `Belge türü: ${document.documentType}`,
      date: document.uploadedAt,
      href: "/panel/belgelerim",
      icon: FileText
    })),
    ...appointments.slice(0, 3).map((appointment) => ({
      title: appointment.legalCategory,
      description: `Randevu durumu: ${appointmentStatusLabels[appointment.status] ?? appointment.status}`,
      date: appointment.preferredDate,
      href: "/panel/randevularim",
      icon: CalendarCheck
    })),
    ...notifications.slice(0, 3).map((notification) => ({
      title: notification.title,
      description: notification.body,
      date: notification.createdAt,
      href: safeClientActionPath(notification.actionUrl),
      icon: Bell
    })),
    ...aiConversations.slice(0, 3).map((conversation) => ({
      title: conversation.category,
      description: `Ön görüşme durumu: ${conversation.status}`,
      date: conversation.updatedAt,
      href: "/ai-asistan",
      icon: Bot
    }))
  ];

  return activities.sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 6);
}
