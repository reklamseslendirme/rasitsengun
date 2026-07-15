"use server";

import { ConsentType } from "@prisma/client";
import { redirect } from "next/navigation";
import { documentUploadSchema } from "@/lib/validations/document";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { createMockDocumentAnalysis } from "@/lib/documents/mock-analysis";
import { db } from "@/lib/db/prisma";
import { queueEmailEvent } from "@/lib/integrations/email-adapter";
import { storageProvider } from "@/lib/storage/provider";
import { recordConsent } from "@/lib/security/consent";
import { writeAuditLog } from "@/lib/security/audit";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { isPresentationRequest } from "@/lib/presentation-request";
import { persistUploadedFile } from "@/lib/storage/compensation";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";

export async function uploadDocumentAction(formData: FormData) {
  if (await isPresentationRequest()) redirect("/belge-yukle?error=presentation");
  const parsed = documentUploadSchema.safeParse(Object.fromEntries(formData.entries()));
  const file = formData.get("file");

  if (!parsed.success || !(file instanceof File) || file.size === 0) {
    redirect("/belge-yukle?error=validation");
  }

  const rate = await enforceRateLimit({
    policyId: "document_upload",
    route: "/belge-yukle",
    method: "POST",
    identity: { documentType: parsed.data.documentType, mimeType: file.type, sizeBucket: Math.ceil(file.size / 1024 / 1024) }
  });
  if (!rate.allowed) redirect("/belge-yukle?error=rate-limit");

  try {
    const document = await persistUploadedFile({
      provider: storageProvider,
      file,
      persist: (stored) => db.$transaction(async (tx) => {
        const created = await tx.document.create({
          data: {
            fileName: stored.fileName,
            fileUrl: stored.fileUrl,
            mimeType: stored.mimeType,
            size: stored.size,
            documentType: sanitizePlainText(parsed.data.documentType, 100)
          }
        });
        await createMockDocumentAnalysis(created, tx);
        await recordConsent({ type: ConsentType.KVKK, accepted: true }, tx);
        await recordConsent({ type: ConsentType.SPECIAL_CATEGORY_DATA, accepted: true }, tx);
        return created;
      }),
      onCleanupFailure: (stored) => writeAuditLog({
        action: "document.upload.compensation.failed",
        entityType: "Document",
        metadata: { mimeType: stored.mimeType, size: stored.size }
      })
    });

    await Promise.all([
      writeAuditLog({
        action: "document.upload",
        entityType: "Document",
        entityId: document.id,
        metadata: { mimeType: document.mimeType, size: document.size }
      }),
      trackConversionEvent({
        stage: "document_upload",
        entityType: "Document",
        entityId: document.id,
        metadata: { documentType: document.documentType, mimeType: document.mimeType }
      }),
      queueEmailEvent({
        eventType: "document_uploaded",
        entityType: "Document",
        entityId: document.id,
        subject: "Yeni belge yüklendi",
        payload: { fileName: document.fileName, documentType: document.documentType }
      })
    ]);
  } catch {
    redirect("/belge-yukle?error=upload");
  }

  redirect("/belge-yukle?success=1");
}
