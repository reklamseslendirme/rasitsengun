import "server-only";

import { queueIntegrationEvent } from "@/lib/integrations/events";

export async function queueEmailEvent(input: {
  eventType: "lead_created" | "appointment_approved" | "document_uploaded";
  recipient?: string | null;
  entityType: string;
  entityId: string;
  subject: string;
  payload: Record<string, unknown>;
}) {
  return queueIntegrationEvent({
    channel: "email",
    eventType: input.eventType,
    recipient: input.recipient,
    entityType: input.entityType,
    entityId: input.entityId,
    payload: {
      adapter: "mock",
      subject: input.subject,
      ...input.payload
    }
  });
}
