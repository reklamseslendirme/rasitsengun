import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { writeAuditLog } from "@/lib/security/audit";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";
import { rateLimitExceededResponse } from "@/lib/rate-limit/response";

export async function GET(request: Request) {
  const session = await auth();
  if (!session || !canManageCases(session.role)) {
    return NextResponse.json({ error: "Yetkisiz" }, { status: 401 });
  }

  const rate = await enforceRateLimit({
    policyId: "lead_export",
    headers: request.headers,
    route: "/admin/leads/export",
    method: "GET",
    actorId: session.sub,
    actorRole: session.role
  });
  if (!rate.allowed) return rateLimitExceededResponse(rate, "Kısa süre içinde tekrar export alınamaz. Lütfen biraz sonra deneyin.");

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

  await writeAuditLog({
    actorId: session.sub,
    action: "lead.export",
    entityType: "Lead",
    metadata: { rowCount: leads.length, scope: session.role === "LAWYER" ? "assigned" : "all" }
  });

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=on-gorusme-talepleri.csv",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function csvCell(value: string) {
  const spreadsheetSafe = /^[=+\-@]/.test(value.trimStart()) ? `'${value}` : value;
  return `"${spreadsheetSafe.replaceAll('"', '""')}"`;
}
