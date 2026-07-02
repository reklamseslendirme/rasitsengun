import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";

export async function GET() {
  const session = await auth();
  if (!session || !canManageCases(session.role)) {
    return NextResponse.json({ error: "Yetkisiz" }, { status: 401 });
  }

  const leads = await db.lead.findMany({
    where: session.role === "LAWYER" ? { assignedUserId: session.sub } : {},
    orderBy: { createdAt: "desc" },
    take: 1000
  });
  const header = ["Ad Soyad", "Telefon", "E-posta", "Kategori", "Durum", "Aciliyet", "Tarih"];
  const rows = leads.map((lead) => [
    lead.fullName,
    lead.phone,
    lead.email ?? "",
    lead.category,
    lead.status,
    lead.urgency,
    lead.createdAt.toISOString()
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=on-gorusme-talepleri.csv"
    }
  });
}

function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}
