import "server-only";

import { queueIntegrationEvent } from "@/lib/integrations/events";

export async function queueWhatsAppLeadNotification(input: {
  leadId: string;
  phone?: string | null;
  fullName: string;
  category: string;
  leadScore?: string | null;
}) {
  return queueIntegrationEvent({
    channel: "whatsapp",
    eventType: "lead_created",
    recipient: input.phone,
    entityType: "Lead",
    entityId: input.leadId,
    payload: {
      adapter: "mock",
      template: "lead_created_internal",
      fullName: input.fullName,
      category: input.category,
      leadScore: input.leadScore ?? "unknown"
    }
  });
}
