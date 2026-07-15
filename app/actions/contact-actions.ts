"use server";

import { redirect } from "next/navigation";
import { contactSchema } from "@/lib/validations/contact";
import { db } from "@/lib/db/prisma";
import { queueEmailEvent } from "@/lib/integrations/email-adapter";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";
import { isPresentationRequest } from "@/lib/presentation-request";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";

export async function createContactMessageAction(formData: FormData) {
  if (await isPresentationRequest()) redirect("/iletisim?error=presentation");
  const parsed = contactSchema.safeParse(Object.fromEntries(formData.entries()));

  if (!parsed.success) {
    redirect("/iletisim?error=validation");
  }

  const rate = await enforceRateLimit({
    policyId: "contact_form",
    route: "/iletisim",
    method: "POST",
    identity: { email: parsed.data.email, phone: parsed.data.phone, subject: parsed.data.subject }
  });
  if (!rate.allowed) redirect("/iletisim?error=rate-limit");

  const message = await db.contactMessage.create({
    data: {
      fullName: sanitizePlainText(parsed.data.fullName, 120),
      email: parsed.data.email || null,
      phone: parsed.data.phone ? sanitizePlainText(parsed.data.phone, 40) : null,
      subject: sanitizePlainText(parsed.data.subject, 160),
      message: sanitizePlainText(parsed.data.message, 3000),
      kvkkConsent: true
    }
  });

  await Promise.all([
    writeAuditLog({
      action: "contact.create",
      entityType: "ContactMessage",
      entityId: message.id
    }),
    queueEmailEvent({
      eventType: "contact_created",
      entityType: "ContactMessage",
      entityId: message.id,
      subject: "Yeni iletişim formu mesajı",
      payload: {
        fullName: message.fullName,
        contactSubject: message.subject,
        email: message.email
      }
    })
  ]);

  redirect("/iletisim?success=1");
}
