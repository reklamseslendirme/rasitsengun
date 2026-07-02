"use server";

import { AppointmentStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth/session";
import { canManageCases } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";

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

  const parsed = appointmentStatusSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    redirect("/admin/randevular?error=validation");
  }

  const appointment = await db.appointment.update({
    where: { id: parsed.data.id },
    data: {
      status: parsed.data.status,
      adminNote: parsed.data.adminNote ? sanitizePlainText(parsed.data.adminNote, 1000) : undefined
    }
  });

  await writeAuditLog({
    actorId: session.sub,
    action: "appointment.status.update",
    entityType: "Appointment",
    entityId: appointment.id,
    metadata: { status: appointment.status }
  });

  revalidatePath("/admin/randevular");
}
