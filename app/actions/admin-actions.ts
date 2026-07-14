"use server";

import { AppointmentStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { appointmentAccessWhere } from "@/lib/auth/ownership";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";
import { isPresentationRequest } from "@/lib/presentation-request";
import { canTransitionAppointmentStatus } from "@/lib/workflows/integrity";

const appointmentStatusSchema = z.object({
  id: z.string().min(1),
  status: z.nativeEnum(AppointmentStatus),
  adminNote: z.string().max(1000).optional().or(z.literal(""))
});

export async function updateAppointmentStatusAction(formData: FormData) {
  const session = await auth();
  if (!session || !canManageCases(session.role)) {
    redirect("/giris");
  }
  if (await isPresentationRequest()) redirect("/admin/randevular?error=presentation");

  const parsed = appointmentStatusSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    redirect("/admin/randevular?error=validation");
  }

  const where = appointmentAccessWhere(session, parsed.data.id);
  const current = where ? await db.appointment.findFirst({ where, select: { id: true, status: true } }) : null;
  if (!current) redirect("/admin/randevular?error=forbidden");
  if (!canTransitionAppointmentStatus(current.status, parsed.data.status)) {
    redirect("/admin/randevular?error=transition");
  }
  const appointment = current.status === parsed.data.status
    ? await db.appointment.findUniqueOrThrow({ where: { id: current.id } })
    : await db.appointment.update({
        where: { id: current.id },
        data: {
          status: parsed.data.status,
          adminNote: parsed.data.adminNote ? sanitizePlainText(parsed.data.adminNote, 1000) : undefined
        }
      });

  if (current.status !== appointment.status) {
    await writeAuditLog({
      actorId: session.sub,
      action: "appointment.status.update",
      entityType: "Appointment",
      entityId: appointment.id,
      metadata: { status: appointment.status }
    });
  }

  revalidatePath("/admin/randevular");
}
