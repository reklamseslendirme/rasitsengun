import Link from "next/link";
import { redirect } from "next/navigation";
import { Bell, BriefcaseBusiness, CalendarCheck, FileText, UserRound } from "lucide-react";
import { auth } from "@/lib/auth/session";
import { db } from "@/lib/db/prisma";
import { DashboardCard } from "@/components/admin/dashboard-card";
import { DataTable } from "@/components/admin/data-table";
import { ClientHeader } from "@/components/client/client-header";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function ClientPanelPage() {
  const session = await auth();
  if (!session) redirect("/giris");

  const [cases, documents, appointments, notifications] = await Promise.all([
    db.clientCase.findMany({ where: { clientId: session.sub, isActive: true }, orderBy: { createdAt: "desc" }, take: 5 }),
    db.document.findMany({ where: { clientId: session.sub, isActive: true }, orderBy: { uploadedAt: "desc" }, take: 5 }),
    db.appointment.findMany({ where: { clientId: session.sub }, orderBy: { createdAt: "desc" }, take: 5 }),
    db.notification.findMany({ where: { userId: session.sub }, orderBy: { createdAt: "desc" }, take: 5 })
  ]);

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-8">
        <div>
          <h1 className="text-2xl font-semibold">Hoş geldiniz{session.name ? `, ${session.name}` : ""}</h1>
          <p className="text-sm text-muted-foreground">Dosyalarınızı, belgelerinizi, randevularınızı ve profil bilgilerinizi buradan takip edebilirsiniz.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-5">
          <Link href="/panel/profilim"><DashboardCard title="Profilim" value="Aç" icon={UserRound} /></Link>
          <Link href="/panel/dosyalarim"><DashboardCard title="Dosyalarım" value={cases.length} icon={BriefcaseBusiness} /></Link>
          <Link href="/panel/belgelerim"><DashboardCard title="Belgelerim" value={documents.length} icon={FileText} /></Link>
          <Link href="/panel/randevularim"><DashboardCard title="Randevularım" value={appointments.length} icon={CalendarCheck} /></Link>
          <Link href="/panel/bildirimlerim"><DashboardCard title="Bildirimlerim" value={notifications.length} icon={Bell} /></Link>
        </div>
        <DataTable
          columns={["Dosya", "Kategori", "Durum", "Tarih"]}
          rows={cases.map((clientCase) => [clientCase.title, clientCase.category, clientCase.status, formatDate(clientCase.createdAt)])}
        />
      </section>
    </main>
  );
}
