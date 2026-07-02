import "server-only";

import { headers } from "next/headers";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db/prisma";

export type ConversionStage =
  | "landing_page"
  | "ai_conversation"
  | "lead"
  | "appointment"
  | "client"
  | "active_case"
  | "document_upload"
  | "calculator_view"
  | "calculator_submit"
  | "calculator_result"
  | "calculator_to_ai"
  | "calculator_to_lead"
  | "calculator_to_appointment";

export async function trackConversionEvent(input: {
  stage: ConversionStage;
  sourcePath?: string | null;
  citySlug?: string | null;
  serviceSlug?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  visitorId?: string | null;
  sessionId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    const headerStore = await headers();
    await db.conversionEvent.create({
      data: {
        stage: input.stage,
        sourcePath: input.sourcePath ?? null,
        citySlug: input.citySlug ?? null,
        serviceSlug: input.serviceSlug ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        visitorId: input.visitorId ?? null,
        sessionId: input.sessionId ?? null,
        metadata: {
          ...(input.metadata ?? {}),
          referrer: headerStore.get("referer"),
          userAgent: headerStore.get("user-agent")
        } as Prisma.InputJsonValue
      }
    });
  } catch {
    // Analytics must never block user-facing flows.
  }
}

export async function getConversionFunnelMetrics() {
  const [landing, ai, lead, appointment, client, activeCase] = await Promise.all([
    db.conversionEvent.count({ where: { stage: "landing_page" } }),
    db.aIConversation.count(),
    db.lead.count(),
    db.appointment.count(),
    db.user.count({ where: { role: "CLIENT" } }),
    db.clientCase.count({ where: { isActive: true, status: { not: "CLOSED" } } })
  ]);

  const stages = [
    { key: "landing_page", label: "Landing Page", value: landing },
    { key: "ai_conversation", label: "AI Görüşmesi", value: ai },
    { key: "lead", label: "Lead", value: lead },
    { key: "appointment", label: "Randevu", value: appointment },
    { key: "client", label: "Müvekkil", value: client },
    { key: "active_case", label: "Aktif Dosya", value: activeCase }
  ];

  return stages.map((stage, index) => {
    const previous = stages[index - 1]?.value ?? stage.value;
    const rate = previous ? Math.round((stage.value / previous) * 100) : 0;
    return { ...stage, rate };
  });
}
