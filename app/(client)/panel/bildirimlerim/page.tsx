import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/session";
import { db } from "@/lib/db/prisma";
import { DataTable } from "@/components/admin/data-table";
import { ClientHeader } from "@/components/client/client-header";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function ClientNotificationsPage() {
  const session = await auth();
  if (!session) redirect("/giris");
  const notifications = await db.notification.findMany({ where: { userId: session.sub }, orderBy: { createdAt: "desc" } });

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-8">
        <h1 className="text-2xl font-semibold">Bildirimlerim</h1>
        <DataTable
          columns={["Başlık", "Mesaj", "Durum", "Tarih"]}
          rows={notifications.map((item) => [item.title, item.body, item.readAt ? "Okundu" : "Yeni", formatDate(item.createdAt)])}
        />
      </section>
    </main>
  );
}
