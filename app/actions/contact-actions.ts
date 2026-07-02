"use server";

import { redirect } from "next/navigation";
import { contactSchema } from "@/lib/validations/contact";
import { db } from "@/lib/db/prisma";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";

export async function createContactMessageAction(formData: FormData) {
  const parsed = contactSchema.safeParse(Object.fromEntries(formData.entries()));

  if (!parsed.success) {
    redirect("/iletisim?error=validation");
  }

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

  await writeAuditLog({
    action: "contact.create",
    entityType: "ContactMessage",
    entityId: message.id
  });

  redirect("/iletisim?success=1");
}
