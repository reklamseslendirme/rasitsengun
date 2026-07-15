import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/session";
import { documentAccessWhere } from "@/lib/auth/ownership";
import { db } from "@/lib/db/prisma";
import { readStoredDocument } from "@/lib/documents/download";
import { safeContentDisposition } from "@/lib/storage/file-safety";
import { writeAuditLog } from "@/lib/security/audit";
import { securityEventTypes } from "@/lib/observability/events";
import { captureEvent } from "@/lib/observability/reporter";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const session = await auth();
  const { id } = await context.params;
  const where = session ? documentAccessWhere(session, id) : null;
  const document = where
    ? await db.document.findFirst({
        where,
        select: { id: true, fileName: true, fileUrl: true, mimeType: true, size: true }
      })
    : null;

  if (!session || !document) {
    const rate = await enforceRateLimit({
      policyId: "document_download_denied",
      headers: request.headers,
      route: "/api/documents/[id]/download",
      method: "GET",
      actorId: session?.sub,
      actorRole: session?.role,
      identity: { operation: "denied_download" }
    });
    if (!rate.allowed) {
      await captureEvent({
        eventType: securityEventTypes.rateLimitSuspiciousBurst,
        category: "security",
        severity: "warning",
        route: "/api/documents/[id]/download",
        method: "GET",
        statusCode: 404,
        actorRole: session?.role,
        operation: "document_download",
        outcome: "rejected",
        metadata: { policyId: rate.policyId, retryAfterSeconds: rate.retryAfterSeconds }
      });
    }
    await captureEvent({
      eventType: securityEventTypes.documentDownloadDenied,
      category: "authorization",
      severity: "warning",
      route: "/api/documents/[id]/download",
      method: "GET",
      statusCode: 404,
      actorRole: session?.role,
      entityType: "Document",
      operation: "document_download",
      outcome: "rejected",
      metadata: { reason: "not_found_or_forbidden" }
    });
    return notFoundResponse();
  }

  try {
    const body = await readStoredDocument(document.fileUrl);
    await writeAuditLog({
      actorId: session.sub,
      action: "document.download",
      entityType: "Document",
      entityId: document.id,
      metadata: { mimeType: document.mimeType, size: document.size }
    });
    return new NextResponse(Buffer.from(body), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Disposition": safeContentDisposition(document.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch {
    return notFoundResponse();
  }
}

function notFoundResponse() {
  return NextResponse.json({ error: "Belge bulunamadı." }, { status: 404, headers: { "Cache-Control": "no-store" } });
}
