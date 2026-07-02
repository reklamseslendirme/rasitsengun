import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/session";
import { db } from "@/lib/db/prisma";
import { DataTable } from "@/components/admin/data-table";
import { ClientHeader } from "@/components/client/client-header";
import { formatDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function ClientCasesPage() {
  const session = await auth();
  if (!session) redirect("/giris");
  const cases = await db.clientCase.findMany({
    where: { clientId: session.sub, isActive: true },
    include: { documents: true },
    orderBy: { createdAt: "desc" }
  });

  return (
    <main className="min-h-screen bg-secondary">
      <ClientHeader />
      <section className="container-page space-y-6 py-8">
        <h1 className="text-2xl font-semibold">Dosyalarım</h1>
        <DataTable
          columns={["Dosya", "Kategori", "Durum", "Duruşma", "Belge"]}
          rows={cases.map((item) => [item.title, item.category, item.status, formatDate(item.nextHearingDate), item.documents.length])}
        />
      </section>
    </main>
  );
}
