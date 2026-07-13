import "server-only";

import { queueIntegrationEvent } from "@/lib/integrations/events";
import { defaultMailRecipient } from "@/lib/mail/config";
import { validateHeaderValue } from "@/lib/mail/validation";

export type EmailEventType =
  | "lead_created"
  | "appointment_created"
  | "appointment_approved"
  | "contact_created"
  | "document_uploaded";

export async function queueEmailEvent(input: {
  eventType: EmailEventType;
  recipient?: string | null;
  entityType: string;
  entityId: string;
  subject: string;
  payload: Record<string, unknown>;
}) {
  return queueIntegrationEvent({
    channel: "email",
    eventType: input.eventType,
    recipient: input.recipient || defaultMailRecipient(),
    entityType: input.entityType,
    entityId: input.entityId,
    payload: {
      adapter: "mail",
      template: input.eventType,
      subject: validateHeaderValue(input.subject, "subject", 180),
      ...input.payload
    }
  });
}
