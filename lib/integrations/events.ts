import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/prisma";

export type IntegrationChannel = "whatsapp" | "email";

export async function queueIntegrationEvent(input: {
  channel: IntegrationChannel;
  eventType: "lead_created" | "appointment_approved" | "document_uploaded";
  recipient?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  payload: Record<string, unknown>;
}) {
  try {
    return await db.integrationEvent.create({
      data: {
        channel: input.channel,
        eventType: input.eventType,
        recipient: input.recipient ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        payload: input.payload as Prisma.InputJsonValue
      }
    });
  } catch {
    return null;
  }
}
