import "server-only";

import { Prisma, type ConsentType } from "@prisma/client";
import { headers } from "next/headers";
import { db } from "@/lib/db/prisma";

export async function recordConsent(input: {
  leadId?: string;
  type: ConsentType;
  accepted: boolean;
  metadata?: Record<string, unknown>;
}, client: Pick<Prisma.TransactionClient, "consentLog"> = db) {
  const headerStore = await headers();

  await client.consentLog.create({
    data: {
      leadId: input.leadId,
      type: input.type,
      accepted: input.accepted,
      version: "2026-06",
      metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      ipAddress: headerStore.get("x-forwarded-for")?.split(",")[0] ?? null,
      userAgent: headerStore.get("user-agent")
    }
  });
}
