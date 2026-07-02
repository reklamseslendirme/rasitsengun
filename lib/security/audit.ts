import "server-only";

import { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { db } from "@/lib/db/prisma";

type AuditInput = {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
};

export async function writeAuditLog(input: AuditInput) {
  try {
    const headerStore = await headers();
    await db.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
        ipAddress: headerStore.get("x-forwarded-for")?.split(",")[0] ?? null
      }
    });
  } catch {
    // Audit logging should not block user-facing flows.
  }
}
