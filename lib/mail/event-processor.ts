import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/prisma";
import { createMailProvider } from "@/lib/mail/provider";
import { renderMailForIntegrationEvent } from "@/lib/mail/templates";

type MailProcessResult = {
  status: "sent" | "failed" | "skipped";
  eventId?: string;
  reason?: string;
};

const processableStatuses = ["queued", "failed"];

export async function processNextPendingMailEvent(): Promise<MailProcessResult> {
  const event = await db.integrationEvent.findFirst({
    where: { channel: "email", status: "queued" },
    orderBy: { createdAt: "asc" }
  });

  if (!event) return { status: "skipped", reason: "no_pending_event" };
  return processMailIntegrationEvent(event.id);
}

export async function processMailIntegrationEvent(eventId: string): Promise<MailProcessResult> {
  const event = await db.integrationEvent.findUnique({ where: { id: eventId } });
  if (!event || event.channel !== "email") return { status: "skipped", eventId, reason: "not_found" };
  if (event.status === "sent") return { status: "skipped", eventId, reason: "already_sent" };
  if (!processableStatuses.includes(event.status)) return { status: "skipped", eventId, reason: "not_processable" };

  const payload = payloadRecord(event.payload);
  const retryCount = numberValue(payload.retryCount) + 1;
  const claimed = await db.integrationEvent.updateMany({
    where: { id: event.id, status: event.status },
    data: {
      status: "processing",
      errorMessage: null,
      payload: {
        ...payload,
        retryCount,
        lastAttemptAt: new Date().toISOString()
      } as Prisma.InputJsonValue
    }
  });

  if (claimed.count !== 1) return { status: "skipped", eventId, reason: "already_claimed" };

  try {
    const provider = createMailProvider();
    const mail = renderMailForIntegrationEvent({ ...event, payload });
    const result = await provider.sendMail(mail);

    await db.integrationEvent.update({
      where: { id: event.id },
      data: {
        status: "sent",
        processedAt: new Date(),
        errorMessage: null,
        payload: {
          ...payload,
          retryCount,
          provider: result.provider,
          messageId: result.messageId,
          sentAt: new Date().toISOString()
        } as Prisma.InputJsonValue
      }
    });

    return { status: "sent", eventId };
  } catch {
    await db.integrationEvent.update({
      where: { id: event.id },
      data: {
        status: "failed",
        processedAt: new Date(),
        errorMessage: "mail_send_failed",
        payload: {
          ...payload,
          retryCount,
          failedAt: new Date().toISOString()
        } as Prisma.InputJsonValue
      }
    });

    return { status: "failed", eventId, reason: "mail_send_failed" };
  }
}

function payloadRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
