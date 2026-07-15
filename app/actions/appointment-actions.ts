"use server";

import { ConsentType, type Appointment } from "@prisma/client";
import { redirect } from "next/navigation";
import { appointmentSchema } from "@/lib/validations/appointment";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { queueEmailEvent } from "@/lib/integrations/email-adapter";
import { recordConsent } from "@/lib/security/consent";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";
import { isPresentationRequest } from "@/lib/presentation-request";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";
import {
  assertFutureAppointment,
  isRecentDuplicateAppointment,
  normalizeEmail,
  normalizePhone
} from "@/lib/workflows/integrity";

export async function createAppointmentAction(formData: FormData) {
  if (await isPresentationRequest()) redirect("/randevu?error=presentation");
  const parsed = appointmentSchema.safeParse(Object.fromEntries(formData.entries()));

  if (!parsed.success) {
    redirect("/randevu?error=validation");
  }

  const phone = normalizePhone(parsed.data.phone);
  const email = normalizeEmail(parsed.data.email);
  if (!phone) redirect("/randevu?error=validation");
  let slot: ReturnType<typeof assertFutureAppointment>;
  try {
    slot = assertFutureAppointment(parsed.data.preferredDate, parsed.data.preferredTime);
  } catch {
    redirect("/randevu?error=validation");
  }

  const rate = await enforceRateLimit({
    policyId: "appointment",
    route: "/randevu",
    method: "POST",
    identity: { phone, email }
  });
  if (!rate.allowed) {
    redirect("/randevu?error=rate-limit");
  }

  const legalCategory = sanitizePlainText(parsed.data.legalCategory, 120);
  let result: { appointment: Appointment; created: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const recent = await tx.appointment.findMany({
        where: { createdAt: { gte: new Date(Date.now() - 2 * 60_000) } },
        orderBy: { createdAt: "desc" },
        take: 25
      });
      const duplicate = recent.find((item) => isRecentDuplicateAppointment(item, {
        phone,
        email,
        preferredDate: slot.date,
        preferredTime: slot.time,
        legalCategory
      }));
      if (duplicate) return { appointment: duplicate, created: false };

      const appointment = await tx.appointment.create({
        data: {
          fullName: sanitizePlainText(parsed.data.fullName, 120),
          phone,
          email,
          appointmentType: parsed.data.appointmentType,
          preferredDate: slot.date,
          preferredTime: slot.time,
          legalCategory,
          note: parsed.data.note ? sanitizePlainText(parsed.data.note, 2000) : null
        }
      });
      await recordConsent({ type: ConsentType.KVKK, accepted: true }, tx);
      await recordConsent({ type: ConsentType.LEGAL_DISCLAIMER, accepted: true }, tx);
      return { appointment, created: true };
    });
  } catch {
    redirect("/randevu?error=save");
  }

  const { appointment, created } = result;
  if (created) await Promise.all([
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
