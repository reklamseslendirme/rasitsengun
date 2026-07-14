"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth, type SessionPayload } from "@/lib/auth/session";
import { clientAccessWhere, notificationAccessWhere } from "@/lib/auth/ownership";
import { safeClientActionPath, safeInternalRedirectPath } from "@/lib/auth/redirects";
import { canAccessAdmin, canManageCases, canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { markKnowledgeSourceIndexed } from "@/lib/knowledge/indexing";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";
import {
  aiSettingAdminSchema,
  dateOrNull,
  emptyToNull,
  hearingAdminSchema,
  hearingStatusSchema,
  internalNoteAdminSchema,
  knowledgeChunkAdminSchema,
  knowledgeSourceAdminSchema,
  notificationAdminSchema,
  notificationStatusSchema,
  systemHealthAdminSchema,
  taskAdminSchema,
  taskStatusSchema
} from "@/lib/validations/priority4";

type AdminSection =
  | "gorevler"
  | "notlar"
  | "durusmalar"
  | "bildirimler"
  | "bilgi-tabani"
  | "ai-ayarlari"
  | "sistem-sagligi";

function toObject(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

function clean(value?: string | null, max = 2000) {
  const text = emptyToNull(value);
  return text ? sanitizePlainText(text, max) : null;
}

function cleanRequired(value: string, max = 2000) {
  return sanitizePlainText(value, max);
}

function safeReturnPath(value: string | null | undefined, fallback: `/admin/${AdminSection}`) {
  return safeInternalRedirectPath(value, ["/admin"]) || fallback;
}

function withMessage(path: string, status: "success" | "error", code: string) {
  return `${path}${path.includes("?") ? "&" : "?"}${status}=${encodeURIComponent(code)}`;
}

function jsonFromText(value?: string | null) {
  const text = emptyToNull(value);
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text);
    return parsed === null ? undefined : (parsed as Prisma.InputJsonValue);
  } catch {
    return cleanRequired(text, 10000) as Prisma.InputJsonValue;
  }
}

async function requireAdmin() {
  const session = await auth();
  if (!session || !canAccessAdmin(session.role)) redirect("/giris");
  return session;
}

async function requireCaseManager() {
  const session = await requireAdmin();
  if (!canManageCases(session.role)) redirect("/admin?error=forbidden");
  return session;
}

async function requireContentManager() {
  const session = await requireAdmin();
  if (!canManageContent(session.role)) redirect("/admin?error=forbidden");
  return session;
}

async function requireSystemManager() {
  const session = await requireAdmin();
  if (!["SUPER_ADMIN", "ADMIN"].includes(session.role)) redirect("/admin?error=forbidden");
  return session;
}

async function audit(session: SessionPayload, action: string, entityType: string, entityId?: string | null, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId: session.sub, action, entityType, entityId, metadata });
}

async function ensureLeadAccess(session: SessionPayload, leadId?: string | null) {
  if (!leadId || session.role !== "LAWYER") return;
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { assignedUserId: true } });
  if (!lead || lead.assignedUserId !== session.sub) redirect("/admin/leads?error=forbidden");
}

async function ensureAppointmentAccess(session: SessionPayload, appointmentId?: string | null) {
  if (!appointmentId || session.role !== "LAWYER") return;
  const appointment = await db.appointment.findUnique({ where: { id: appointmentId }, select: { assignedLawyerId: true } });
  if (!appointment || appointment.assignedLawyerId !== session.sub) redirect("/admin/randevular?error=forbidden");
}

async function ensureCaseAccess(session: SessionPayload, caseId?: string | null) {
  if (!caseId || session.role !== "LAWYER") return;
  const clientCase = await db.clientCase.findUnique({ where: { id: caseId }, select: { assignedLawyerId: true } });
  if (!clientCase || clientCase.assignedLawyerId !== session.sub) redirect("/admin/dosyalar?error=forbidden");
}

async function ensureClientAccess(session: SessionPayload, clientId?: string | null) {
  if (!clientId || session.role !== "LAWYER") return;
  const where = clientAccessWhere(session, clientId);
  const client = where ? await db.user.findFirst({ where, select: { id: true } }) : null;
  if (!client) redirect("/admin/muvekkiller?error=forbidden");
}

async function ensureNotificationAccess(session: SessionPayload, notificationId: string) {
  const where = notificationAccessWhere(session, notificationId);
  const notification = where ? await db.notification.findFirst({ where, select: { id: true } }) : null;
  if (!notification) redirect("/admin/bildirimler?error=forbidden");
}

async function addTimeline(caseId: string | null | undefined, session: SessionPayload, eventType: string, title: string, description?: string | null) {
  if (!caseId) return;
  try {
    await db.caseTimelineEvent.create({
      data: {
        caseId,
        eventType,
        title,
        description: description ?? null,
        actorId: session.sub
      }
    });
  } catch {
    // Timeline should not block the main admin action.
  }
}

function relatedIds(input: { entityType?: string | null; entityId?: string | null; caseId?: string | null; leadId?: string | null; appointmentId?: string | null; clientId?: string | null }) {
  let entityType = clean(input.entityType, 80) ?? "";
  let entityId = clean(input.entityId, 120) ?? "";
  const normalized = entityType.toLowerCase();
  const caseId = emptyToNull(input.caseId) ?? (["case", "dosya"].includes(normalized) ? entityId : null);
  const leadId = emptyToNull(input.leadId) ?? (["lead", "on-gorusme", "ön görüşme"].includes(normalized) ? entityId : null);
  const appointmentId = emptyToNull(input.appointmentId) ?? (["appointment", "randevu"].includes(normalized) ? entityId : null);
  const clientId = emptyToNull(input.clientId) ?? (["client", "muvekkil", "müvekkil"].includes(normalized) ? entityId : null);

  if (!entityType && caseId) {
    entityType = "case";
    entityId = caseId;
  } else if (!entityType && leadId) {
    entityType = "lead";
    entityId = leadId;
  } else if (!entityType && appointmentId) {
    entityType = "appointment";
    entityId = appointmentId;
  } else if (!entityType && clientId) {
    entityType = "client";
    entityId = clientId;
  }

  return {
    entityType,
    entityId,
    caseId,
    leadId,
    appointmentId,
    clientId
  };
}

export async function upsertTaskAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = taskAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/gorevler");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  const relation = relatedIds(parsed.data);
  if (parsed.data.id) {
    const existing = await db.task.findUnique({ where: { id: parsed.data.id }, select: { caseId: true, leadId: true, appointmentId: true } });
    if (!existing) redirect(withMessage(returnPath, "error", "forbidden"));
    await ensureCaseAccess(session, existing.caseId);
    await ensureLeadAccess(session, existing.leadId);
    await ensureAppointmentAccess(session, existing.appointmentId);
  }
  await ensureCaseAccess(session, relation.caseId);
  await ensureLeadAccess(session, relation.leadId);
  await ensureAppointmentAccess(session, relation.appointmentId);

  try {
    const data = {
      title: cleanRequired(parsed.data.title, 180),
      description: clean(parsed.data.description, 3000),
      status: parsed.data.status,
      priority: parsed.data.priority,
      dueDate: dateOrNull(parsed.data.dueDate),
      entityType: relation.entityType || null,
      entityId: relation.entityId || null,
      caseId: relation.caseId,
      leadId: relation.leadId,
      appointmentId: relation.appointmentId,
      assignedUserId: session.role === "LAWYER" ? session.sub : emptyToNull(parsed.data.assignedUserId)
    };
    const task = parsed.data.id
      ? await db.task.update({ where: { id: parsed.data.id }, data })
      : await db.task.create({ data: { ...data, createdById: session.sub } });
    await audit(session, parsed.data.id ? "task.update" : "task.create", "Task", task.id, { status: task.status, priority: task.priority });
    await addTimeline(relation.caseId, session, parsed.data.id ? "task.update" : "task.create", `Görev: ${task.title}`, task.description);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/gorevler");
  if (relation.caseId) revalidatePath("/admin/dosyalar");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function updateTaskStatusAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = taskStatusSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/gorevler");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  const task = await db.task.findUnique({ where: { id: parsed.data.id }, select: { caseId: true, leadId: true, appointmentId: true, title: true } });
  if (!task) redirect(withMessage(returnPath, "error", "forbidden"));
  await ensureCaseAccess(session, task?.caseId);
  await ensureLeadAccess(session, task?.leadId);
  await ensureAppointmentAccess(session, task?.appointmentId);

  await db.task.update({ where: { id: parsed.data.id }, data: { status: parsed.data.status } });
  await audit(session, "task.status.update", "Task", parsed.data.id, { status: parsed.data.status });
  await addTimeline(task?.caseId, session, "task.status.update", `Görev durumu: ${task?.title ?? "Görev"}`, parsed.data.status);
  revalidatePath("/admin/gorevler");
  if (task?.caseId) revalidatePath("/admin/dosyalar");
  redirect(withMessage(returnPath, "success", "status"));
}

export async function upsertInternalNoteAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = internalNoteAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/notlar");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  const relation = relatedIds(parsed.data);
  if (!relation.entityType || !relation.entityId) redirect(withMessage(returnPath, "error", "validation"));
  if (parsed.data.id) {
    const existing = await db.internalNote.findUnique({ where: { id: parsed.data.id }, select: { caseId: true, leadId: true, appointmentId: true, clientId: true } });
    if (!existing) redirect(withMessage(returnPath, "error", "forbidden"));
    await ensureCaseAccess(session, existing.caseId);
    await ensureLeadAccess(session, existing.leadId);
    await ensureAppointmentAccess(session, existing.appointmentId);
    await ensureClientAccess(session, existing.clientId);
  }
  await ensureCaseAccess(session, relation.caseId);
  await ensureLeadAccess(session, relation.leadId);
  await ensureAppointmentAccess(session, relation.appointmentId);
  await ensureClientAccess(session, relation.clientId);

  try {
    const data = {
      content: cleanRequired(parsed.data.content, 5000),
      entityType: relation.entityType,
      entityId: relation.entityId,
      caseId: relation.caseId,
      leadId: relation.leadId,
      appointmentId: relation.appointmentId,
      clientId: relation.clientId,
      authorId: session.sub,
      isPinned: parsed.data.isPinned
    };
    const note = parsed.data.id
      ? await db.internalNote.update({ where: { id: parsed.data.id }, data })
      : await db.internalNote.create({ data });
    await audit(session, parsed.data.id ? "internalNote.update" : "internalNote.create", "InternalNote", note.id, { entityType: note.entityType, entityId: note.entityId });
    await addTimeline(relation.caseId, session, "internalNote.create", "İç not eklendi", note.content.slice(0, 240));
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/notlar");
  revalidatePath("/admin/leads");
  revalidatePath("/admin/randevular");
  revalidatePath("/admin/muvekkiller");
  revalidatePath("/admin/dosyalar");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function upsertHearingAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = hearingAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/durusmalar");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  const caseId = emptyToNull(parsed.data.caseId);
  if (parsed.data.id) {
    const existing = await db.hearing.findUnique({ where: { id: parsed.data.id }, select: { caseId: true } });
    if (!existing) redirect(withMessage(returnPath, "error", "forbidden"));
    await ensureCaseAccess(session, existing.caseId);
  }
  await ensureCaseAccess(session, caseId);

  try {
    const hearing = parsed.data.id
      ? await db.hearing.update({
          where: { id: parsed.data.id },
          data: {
            caseId,
            title: cleanRequired(parsed.data.title, 180),
            courtName: clean(parsed.data.courtName, 180),
            hearingDate: new Date(parsed.data.hearingDate),
            hearingTime: clean(parsed.data.hearingTime, 20),
            status: parsed.data.status,
            notes: clean(parsed.data.notes, 3000)
          }
        })
      : await db.hearing.create({
          data: {
            caseId,
            title: cleanRequired(parsed.data.title, 180),
            courtName: clean(parsed.data.courtName, 180),
            hearingDate: new Date(parsed.data.hearingDate),
            hearingTime: clean(parsed.data.hearingTime, 20),
            status: parsed.data.status,
            notes: clean(parsed.data.notes, 3000)
          }
        });
    await audit(session, parsed.data.id ? "hearing.update" : "hearing.create", "Hearing", hearing.id, { status: hearing.status });
    await addTimeline(caseId, session, parsed.data.id ? "hearing.update" : "hearing.create", `Duruşma: ${hearing.title}`, hearing.courtName);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/durusmalar");
  if (caseId) revalidatePath("/admin/dosyalar");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function updateHearingStatusAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = hearingStatusSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/durusmalar");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  const existing = await db.hearing.findUnique({ where: { id: parsed.data.id }, select: { caseId: true, title: true } });
  if (!existing) redirect(withMessage(returnPath, "error", "forbidden"));
  await ensureCaseAccess(session, existing?.caseId);
  await db.hearing.update({ where: { id: parsed.data.id }, data: { status: parsed.data.status } });
  await audit(session, "hearing.status.update", "Hearing", parsed.data.id, { status: parsed.data.status });
  await addTimeline(existing?.caseId, session, "hearing.status.update", `Duruşma durumu: ${existing?.title ?? "Duruşma"}`, parsed.data.status);
  revalidatePath("/admin/durusmalar");
  if (existing?.caseId) revalidatePath("/admin/dosyalar");
  redirect(withMessage(returnPath, "success", "status"));
}

export async function upsertNotificationAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = notificationAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/bildirimler");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));
  if (parsed.data.id) await ensureNotificationAccess(session, parsed.data.id);
  if (session.role === "LAWYER" && parsed.data.userId !== session.sub) redirect(withMessage(returnPath, "error", "forbidden"));
  const targetUserId = session.role === "LAWYER" ? session.sub : parsed.data.userId;
  const targetUser = await db.user.findUnique({ where: { id: targetUserId }, select: { role: true } });
  if (!targetUser) redirect(withMessage(returnPath, "error", "forbidden"));
  const requestedActionUrl = clean(parsed.data.actionUrl, 240);
  const actionUrl = targetUser.role === "CLIENT"
    ? safeClientActionPath(requestedActionUrl)
    : safeInternalRedirectPath(requestedActionUrl) || null;

  try {
    const data = {
      userId: targetUserId,
      title: cleanRequired(parsed.data.title, 180),
      body: cleanRequired(parsed.data.body, 2000),
      type: parsed.data.type,
      priority: parsed.data.priority,
      channel: parsed.data.channel,
      entityType: clean(parsed.data.entityType, 80),
      entityId: clean(parsed.data.entityId, 120),
      actionUrl,
      isArchived: parsed.data.isArchived
    };
    const notification = parsed.data.id
      ? await db.notification.update({ where: { id: parsed.data.id }, data })
      : await db.notification.create({ data });
    await audit(session, parsed.data.id ? "notification.update" : "notification.create", "Notification", notification.id);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/bildirimler");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function updateNotificationStatusAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = notificationStatusSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/bildirimler");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));
  await ensureNotificationAccess(session, parsed.data.id);

  const data =
    parsed.data.action === "read"
      ? { readAt: new Date() }
      : parsed.data.action === "archive"
        ? { isArchived: true }
        : { isArchived: false };
  await db.notification.update({ where: { id: parsed.data.id }, data });
  await audit(session, `notification.${parsed.data.action}`, "Notification", parsed.data.id);
  revalidatePath("/admin/bildirimler");
  redirect(withMessage(returnPath, "success", parsed.data.action === "read" ? "status" : "archived"));
}

export async function upsertKnowledgeSourceAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = knowledgeSourceAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/bilgi-tabani");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const data = {
      title: cleanRequired(parsed.data.title, 180),
      slug: parsed.data.slug,
      sourceType: parsed.data.sourceType,
      category: clean(parsed.data.category, 120),
      url: clean(parsed.data.url, 300),
      status: parsed.data.status,
      summary: clean(parsed.data.summary, 3000),
      metadata: jsonFromText(parsed.data.metadataText),
      createdById: session.sub
    };
    const source = parsed.data.id
      ? await db.knowledgeSource.update({ where: { id: parsed.data.id }, data })
      : await db.knowledgeSource.create({ data });
    await audit(session, parsed.data.id ? "knowledgeSource.update" : "knowledgeSource.create", "KnowledgeSource", source.id, { status: source.status });
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/bilgi-tabani");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function upsertKnowledgeChunkAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = knowledgeChunkAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/bilgi-tabani");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const data = {
      sourceId: parsed.data.sourceId,
      title: clean(parsed.data.title, 180),
      content: cleanRequired(parsed.data.content, 20000),
      order: parsed.data.order,
      metadata: jsonFromText(parsed.data.metadataText)
    };
    const chunk = parsed.data.id
      ? await db.knowledgeChunk.update({ where: { id: parsed.data.id }, data })
      : await db.knowledgeChunk.create({ data });
    await markKnowledgeSourceIndexed(parsed.data.sourceId);
    await audit(session, parsed.data.id ? "knowledgeChunk.update" : "knowledgeChunk.create", "KnowledgeChunk", chunk.id, { sourceId: chunk.sourceId });
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/bilgi-tabani");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function upsertAISettingAction(formData: FormData) {
  const session = await requireSystemManager();
  const parsed = aiSettingAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/ai-ayarlari");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const data = {
      key: parsed.data.key,
      value: jsonFromText(parsed.data.valueText) ?? cleanRequired(parsed.data.valueText, 10000),
      group: cleanRequired(parsed.data.group, 80),
      isSecret: parsed.data.isSecret
    };
    const setting = parsed.data.id
      ? await db.aISetting.update({ where: { id: parsed.data.id }, data })
      : await db.aISetting.upsert({
          where: { key: parsed.data.key },
          update: data,
          create: data
        });
    await audit(session, parsed.data.id ? "aiSetting.update" : "aiSetting.upsert", "AISetting", setting.id, { key: setting.key, group: setting.group });
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/ai-ayarlari");
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function createSystemHealthCheckAction(formData: FormData) {
  const session = await requireSystemManager();
  const parsed = systemHealthAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), "/admin/sistem-sagligi");
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const check = await db.systemHealthCheck.create({
      data: {
        service: cleanRequired(parsed.data.service, 120),
        status: parsed.data.status,
        message: clean(parsed.data.message, 1000),
        latencyMs: typeof parsed.data.latencyMs === "number" ? parsed.data.latencyMs : null,
        metadata: jsonFromText(parsed.data.metadataText)
      }
    });
    await audit(session, "systemHealthCheck.create", "SystemHealthCheck", check.id, { service: check.service, status: check.status });
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath("/admin/sistem-sagligi");
  redirect(withMessage(returnPath, "success", "created"));
}
