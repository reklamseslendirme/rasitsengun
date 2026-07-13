"use server";

import { ConsentType } from "@prisma/client";
import { redirect } from "next/navigation";
import { appointmentSchema } from "@/lib/validations/appointment";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { queueEmailEvent } from "@/lib/integrations/email-adapter";
import { recordConsent } from "@/lib/security/consent";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";

export async function createAppointmentAction(formData: FormData) {
  const parsed = appointmentSchema.safeParse(Object.fromEntries(formData.entries()));

  if (!parsed.success) {
    redirect("/randevu?error=validation");
  }

  const rate = checkRateLimit(`appointment:${parsed.data.phone}`, 5, 10 * 60_000);
  if (!rate.allowed) {
    redirect("/randevu?error=rate-limit");
  }

  const appointment = await db.appointment.create({
    data: {
      fullName: sanitizePlainText(parsed.data.fullName, 120),
      phone: sanitizePlainText(parsed.data.phone, 40),
      email: parsed.data.email || null,
      appointmentType: parsed.data.appointmentType,
      preferredDate: new Date(parsed.data.preferredDate),
      preferredTime: sanitizePlainText(parsed.data.preferredTime, 20),
      legalCategory: sanitizePlainText(parsed.data.legalCategory, 120),
      note: parsed.data.note ? sanitizePlainText(parsed.data.note, 2000) : null
    }
  });

  await Promise.all([
    recordConsent({ type: ConsentType.KVKK, accepted: true }),
    recordConsent({ type: ConsentType.LEGAL_DISCLAIMER, accepted: true }),
    writeAuditLog({
      action: "appointment.create",
      entityType: "Appointment",
      entityId: appointment.id,
      metadata: { appointmentType: appointment.appointmentType }
    }),
    trackConversionEvent({
      stage: "appointment",
      sourcePath: parsed.data.sourcePath || null,
      entityType: "Appointment",
      entityId: appointment.id,
      metadata: {
        appointmentType: appointment.appointmentType,
        legalCategory: appointment.legalCategory,
        calculatorSlug: parsed.data.calculatorSlug || null,
        calculationResultId: parsed.data.calculationResultId || null
      }
    }),
    queueEmailEvent({
      eventType: "appointment_created",
      entityType: "Appointment",
      entityId: appointment.id,
      subject: "Yeni randevu talebi",
      payload: {
        fullName: appointment.fullName,
        legalCategory: appointment.legalCategory,
        preferredDate: appointment.preferredDate,
        preferredTime: appointment.preferredTime,
        email: appointment.email
      }
    })
  ]);

  redirect("/randevu?success=1");
}
