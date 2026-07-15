"use server";

import { ConsentType, type Lead } from "@prisma/client";
import { redirect } from "next/navigation";
import { leadSchema } from "@/lib/validations/lead";
import { qualifyLead } from "@/lib/ai/lead-qualification";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { db } from "@/lib/db/prisma";
import { queueEmailEvent } from "@/lib/integrations/email-adapter";
import { queueWhatsAppLeadNotification } from "@/lib/integrations/whatsapp-adapter";
import { recordConsent } from "@/lib/security/consent";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";
import { isPresentationRequest } from "@/lib/presentation-request";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";
import {
  isRecentDuplicateLead,
  normalizeEmail,
  normalizePhone,
  parseCalendarDate
} from "@/lib/workflows/integrity";

export async function createLeadAction(formData: FormData) {
  if (await isPresentationRequest()) redirect("/on-gorusme?error=presentation");
  const parsed = leadSchema.safeParse(Object.fromEntries(formData.entries()));

  if (!parsed.success) {
    redirect("/on-gorusme?error=validation");
  }

  const phone = normalizePhone(parsed.data.phone);
  const email = normalizeEmail(parsed.data.email);
  if (!phone) redirect("/on-gorusme?error=validation");

  const rate = await enforceRateLimit({
    policyId: "lead",
    route: "/on-gorusme",
    method: "POST",
    identity: { phone, email }
  });
  if (!rate.allowed) {
    redirect("/on-gorusme?error=rate-limit");
  }

  const category = sanitizePlainText(parsed.data.category, 120);
  const summary = sanitizePlainText(parsed.data.summary, 4000);
  const qualification = qualifyLead({ category, message: summary });
  let eventDate: Date | null = null;
  try {
    eventDate = parsed.data.eventDate ? parseCalendarDate(parsed.data.eventDate) : null;
  } catch {
    redirect("/on-gorusme?error=validation");
  }
  let result: { lead: Lead; created: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const recent = await tx.lead.findMany({
        where: { createdAt: { gte: new Date(Date.now() - 2 * 60_000) } },
        orderBy: { createdAt: "desc" },
        take: 25
      });
      const duplicate = recent.find((item) => isRecentDuplicateLead(item, { phone, email, category, summary }));
      if (duplicate) return { lead: duplicate, created: false };

      const lead = await tx.lead.create({
        data: {
          fullName: sanitizePlainText(parsed.data.fullName, 120),
          phone,
          email,
          city: sanitizePlainText(parsed.data.city, 80),
          district: parsed.data.district ? sanitizePlainText(parsed.data.district, 80) : null,
          category,
          summary,
          eventDate,
          hasCaseOrEnforcement: parsed.data.hasCaseOrEnforcement,
          opposingPartyType: parsed.data.opposingPartyType
            ? sanitizePlainText(parsed.data.opposingPartyType, 80)
            : null,
          wantsDocumentUpload: parsed.data.wantsDocumentUpload,
          urgency: strongestUrgency(parsed.data.urgency, qualification.urgencyLevel),
          leadScore: qualification.leadScore,
          qualification,
          sourcePath: parsed.data.sourcePath || null,
          citySlug: parsed.data.citySlug || null,
          serviceSlug: parsed.data.serviceSlug || null,
          aiConversationId: parsed.data.aiConversationId || null,
          calculatorSlug: parsed.data.calculatorSlug || null,
          kvkkConsent: true,
          contactConsent: parsed.data.contactConsent === "on",
          legalDisclaimerConsent: true
        }
      });
      await recordConsent({ leadId: lead.id, type: ConsentType.KVKK, accepted: true }, tx);
      await recordConsent({ leadId: lead.id, type: ConsentType.LEGAL_DISCLAIMER, accepted: true }, tx);
      await recordConsent({
        leadId: lead.id,
        type: ConsentType.CONTACT_PERMISSION,
        accepted: parsed.data.contactConsent === "on"
      }, tx);
      return { lead, created: true };
    });
  } catch {
    redirect("/on-gorusme?error=save");
  }

  const { lead, created } = result;
  if (created) await Promise.all([
    writeAuditLog({
      action: "lead.create",
      entityType: "Lead",
      entityId: lead.id,
      metadata: { category: lead.category, urgency: lead.urgency, leadScore: lead.leadScore }
    }),
    trackConversionEvent({
      stage: "lead",
      sourcePath: lead.sourcePath,
      citySlug: lead.citySlug,
      serviceSlug: lead.serviceSlug,
      entityType: "Lead",
      entityId: lead.id,
      metadata: { leadScore: lead.leadScore, category: lead.category, calculatorSlug: lead.calculatorSlug }
    }),
    parsed.data.calculationResultId
      ? db.calculationResult.update({
          where: { id: parsed.data.calculationResultId },
          data: { leadId: lead.id }
        }).catch(() => null)
      : Promise.resolve(null),
    queueWhatsAppLeadNotification({
      leadId: lead.id,
      phone: lead.phone,
      fullName: lead.fullName,
      category: lead.category,
      leadScore: lead.leadScore
    }),
    queueEmailEvent({
      eventType: "lead_created",
      entityType: "Lead",
      entityId: lead.id,
      subject: "Yeni ön görüşme talebi",
      payload: { fullName: lead.fullName, category: lead.category, leadScore: lead.leadScore, email: lead.email }
    })
  ]);

  redirect("/on-gorusme?success=1");
}

function strongestUrgency(a: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL", b: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL") {
  const order = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
  return order[a] >= order[b] ? a : b;
}
