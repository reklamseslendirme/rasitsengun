"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { auth } from "@/lib/auth/session";
import { verifyEditorialRevisionCsrfToken } from "@/lib/editorial/revision-action-helpers";
import { editorialRevisionWorkflowService } from "@/lib/editorial/revision-workflow-service";
import { isEditorialRevisionWorkflowError } from "@/lib/editorial/revision-workflow-errors";
import {
  createHumanEditorialRevisionSchema,
  formDataToRecord,
  publishEditorialRevisionSchema,
  requestEditorialChangesSchema,
  reviewEditorialRevisionSchema
} from "@/lib/validations/editorial-revision";

export async function requestEditorialChangesAction(formData: FormData) {
  const session = await requireEditorialMutationSession();
  const parsed = requestEditorialChangesSchema.safeParse(formDataToRecord(formData));
  if (!parsed.success) redirect(errorPath("/admin/icerik-onay-merkezi", "validation"));
  const originVerified = await verifyOrigin();
  const csrfVerified = verifyEditorialRevisionCsrfToken(parsed.data.csrfToken, session, parsed.data.itemId);
  try {
    await editorialRevisionWorkflowService.requestEditorialChanges({
      itemId: parsed.data.itemId,
      expectedItemVersion: parsed.data.expectedItemVersion,
      expectedCurrentRevisionNumber: parsed.data.expectedCurrentRevisionNumber,
      reason: parsed.data.reason,
      idempotencyKey: parsed.data.idempotencyKey,
      context: {
        actor: { userId: session.sub, role: session.role },
        originVerified,
        csrfVerified
      }
    });
  } catch (error) {
    redirect(errorPath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`, errorCode(error)));
  }
  revalidatePath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`);
  revalidatePath("/admin/icerik-onay-merkezi");
  redirect(`/admin/icerik-onay-merkezi/${parsed.data.itemId}?success=changes-requested`);
}

export async function createHumanEditorialRevisionAction(formData: FormData) {
  const session = await requireEditorialMutationSession();
  const parsed = createHumanEditorialRevisionSchema.safeParse(formDataToRecord(formData));
  if (!parsed.success) redirect(errorPath("/admin/icerik-onay-merkezi", "validation"));
  const originVerified = await verifyOrigin();
  const csrfVerified = verifyEditorialRevisionCsrfToken(parsed.data.csrfToken, session, parsed.data.itemId);
  try {
    await editorialRevisionWorkflowService.createHumanEditorialRevision({
      itemId: parsed.data.itemId,
      expectedItemVersion: parsed.data.expectedItemVersion,
      expectedCurrentRevisionNumber: parsed.data.expectedCurrentRevisionNumber,
      title: parsed.data.title,
      summary: parsed.data.summary || null,
      content: parsed.data.content,
      changeSummary: parsed.data.changeSummary,
      idempotencyKey: parsed.data.idempotencyKey,
      context: {
        actor: { userId: session.sub, role: session.role },
        originVerified,
        csrfVerified
      }
    });
  } catch (error) {
    redirect(errorPath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}/duzenle`, errorCode(error)));
  }
  revalidatePath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`);
  revalidatePath("/admin/icerik-onay-merkezi");
  redirect(`/admin/icerik-onay-merkezi/${parsed.data.itemId}?success=revision-created`);
}

export async function reviewEditorialRevisionAction(formData: FormData) {
  const session = await requireEditorialMutationSession();
  const parsed = reviewEditorialRevisionSchema.safeParse(formDataToRecord(formData));
  if (!parsed.success) redirect(errorPath("/admin/icerik-onay-merkezi", "validation"));
  const originVerified = await verifyOrigin();
  const csrfVerified = verifyEditorialRevisionCsrfToken(parsed.data.csrfToken, session, parsed.data.itemId);
  try {
    await editorialRevisionWorkflowService.reviewEditorialRevision({
      itemId: parsed.data.itemId,
      expectedItemVersion: parsed.data.expectedItemVersion,
      expectedCurrentRevisionNumber: parsed.data.expectedCurrentRevisionNumber,
      decision: parsed.data.decision,
      reason: parsed.data.reason || null,
      idempotencyKey: parsed.data.idempotencyKey,
      context: {
        actor: { userId: session.sub, role: session.role },
        originVerified,
        csrfVerified
      }
    });
  } catch (error) {
    redirect(errorPath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`, errorCode(error)));
  }
  revalidatePath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`);
  revalidatePath("/admin/icerik-onay-merkezi");
  redirect(`/admin/icerik-onay-merkezi/${parsed.data.itemId}?success=reviewed`);
}

export async function publishEditorialRevisionAction(formData: FormData) {
  const session = await requireEditorialMutationSession();
  const parsed = publishEditorialRevisionSchema.safeParse(formDataToRecord(formData));
  if (!parsed.success) redirect(errorPath("/admin/icerik-onay-merkezi", "validation"));
  const originVerified = await verifyOrigin();
  const csrfVerified = verifyEditorialRevisionCsrfToken(parsed.data.csrfToken, session, parsed.data.itemId);
  try {
    await editorialRevisionWorkflowService.publishEditorialRevision({
      itemId: parsed.data.itemId,
      expectedItemVersion: parsed.data.expectedItemVersion,
      expectedCurrentRevisionNumber: parsed.data.expectedCurrentRevisionNumber,
      idempotencyKey: parsed.data.idempotencyKey,
      context: {
        actor: { userId: session.sub, role: session.role },
        originVerified,
        csrfVerified
      }
    });
  } catch (error) {
    redirect(errorPath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`, errorCode(error)));
  }
  revalidatePath(`/admin/icerik-onay-merkezi/${parsed.data.itemId}`);
  revalidatePath("/admin/icerik-onay-merkezi");
  revalidatePath("/sitemap.xml");
  redirect(`/admin/icerik-onay-merkezi/${parsed.data.itemId}?success=published`);
}

async function requireEditorialMutationSession() {
  const session = await auth();
  if (!session || !canUseEditorialMutation(session.role)) redirect("/giris");
  return session;
}

function canUseEditorialMutation(role?: Role | null) {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "LAWYER" || role === "EDITOR";
}

async function verifyOrigin() {
  const headerStore = await headers();
  const origin = headerStore.get("origin");
  const host = headerStore.get("host");
  const forwardedProto = headerStore.get("x-forwarded-proto") ?? (host?.startsWith("localhost") || host?.startsWith("127.0.0.1") ? "http" : "https");
  if (!origin || !host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host && parsed.protocol.replace(":", "") === forwardedProto;
  } catch {
    return false;
  }
}

function errorPath(path: string, code: string) {
  return `${path}?error=${encodeURIComponent(code)}`;
}

function errorCode(error: unknown) {
  if (isEditorialRevisionWorkflowError(error)) return error.code.toLowerCase();
  return "mutation_failed";
}
