"use server";

import { AppointmentStatus, AppointmentType, CaseStatus, ConsentType, Prisma, Role, type Appointment } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth, type SessionPayload } from "@/lib/auth/session";
import { requireClientSession } from "@/lib/auth/client-guard";
import { clientAccessWhere, documentAccessWhere } from "@/lib/auth/ownership";
import { canAssignRole, canManageCases, canManageUnassignedIntake, canManageUserRecord, canManageUsers } from "@/lib/auth/roles";
import { hashPassword } from "@/lib/auth/password";
import { db } from "@/lib/db/prisma";
import { storageProvider } from "@/lib/storage/provider";
import { persistUploadedFile } from "@/lib/storage/compensation";
import { trackConversionEvent } from "@/lib/analytics/conversion";
import { createMockDocumentAnalysis } from "@/lib/documents/mock-analysis";
import { queueEmailEvent } from "@/lib/integrations/email-adapter";
import { sanitizePlainText } from "@/lib/security/sanitize";
import { writeAuditLog } from "@/lib/security/audit";
import { recordConsent } from "@/lib/security/consent";
import { isPresentationRequest } from "@/lib/presentation-request";
import {
  appointmentSlot,
  assertFutureAppointment,
  assertTransition,
  calendarDayRange,
  canTransitionAppointmentStatus,
  canTransitionCaseStatus,
  canTransitionLeadStatus,
  isOperationalCase,
  normalizeEmail,
  normalizePhone,
  parseCalendarDate
} from "@/lib/workflows/integrity";
import {
  convertLeadToAppointmentRecord,
  convertLeadToCaseRecord,
  convertLeadToClientRecord
} from "@/lib/workflows/lead-conversion";
import {
  aiConversationAdminSchema,
  appointmentAdminSchema,
  caseAdminSchema,
  clientAdminSchema,
  clientAppointmentSchema,
  clientDocumentUploadSchema,
  documentAdminSchema,
  emptyToNull,
  leadAdminSchema,
  leadAppointmentSchema,
  leadCaseSchema,
  passwordResetSchema,
  profileUpdateSchema,
  splitLines,
  userAdminSchema
} from "@/lib/validations/admin-crm";

type AdminSection =
  | "leads"
  | "randevular"
  | "muvekkiller"
  | "dosyalar"
  | "belgeler"
  | "ai-gorusmeleri"
  | "kullanicilar";

function toObject(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

function path(section: AdminSection, status: "success" | "error", code: string, extra?: string) {
  return `/admin/${section}?${status}=${encodeURIComponent(code)}${extra ?? ""}`;
}

async function requireCaseManager() {
  const session = await auth();
  if (!session || !canManageCases(session.role)) redirect("/giris");
  if (await isPresentationRequest()) redirect("/admin?error=presentation");
  return session;
}

async function requireUserManager() {
  const session = await auth();
  if (!session || !canManageUsers(session.role)) redirect("/giris");
  if (await isPresentationRequest()) redirect("/admin?error=presentation");
  return session;
}

async function requireIntakeManager() {
  const session = await auth();
  if (!session || !canManageUnassignedIntake(session.role)) redirect("/giris");
  if (await isPresentationRequest()) redirect("/admin?error=presentation");
  return session;
}

async function audit(session: SessionPayload, action: string, entityType: string, entityId?: string | null, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId: session.sub, action, entityType, entityId, metadata });
}

async function ensureLeadAccess(session: SessionPayload, leadId?: string | null) {
  if (!leadId) return;
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { assignedUserId: true } });
  if (!lead || (session.role === "LAWYER" && lead.assignedUserId !== session.sub)) redirect(path("leads", "error", "forbidden"));
}

async function ensureAppointmentAccess(session: SessionPayload, appointmentId?: string | null) {
  if (!appointmentId) return;
  const appointment = await db.appointment.findUnique({ where: { id: appointmentId }, select: { assignedLawyerId: true } });
  if (!appointment || (session.role === "LAWYER" && appointment.assignedLawyerId !== session.sub)) redirect(path("randevular", "error", "forbidden"));
}

async function ensureCaseAccess(session: SessionPayload, caseId?: string | null) {
  if (!caseId) return;
  const clientCase = await db.clientCase.findUnique({ where: { id: caseId }, select: { assignedLawyerId: true } });
  if (!clientCase || (session.role === "LAWYER" && clientCase.assignedLawyerId !== session.sub)) redirect(path("dosyalar", "error", "forbidden"));
}

async function ensureClientAccess(session: SessionPayload, clientId?: string | null) {
  if (!clientId) return;
  const where = session.role === "LAWYER" ? clientAccessWhere(session, clientId) : { id: clientId, role: Role.CLIENT, isActive: true };
  const client = where ? await db.user.findFirst({ where, select: { id: true } }) : null;
  if (!client) redirect(path("dosyalar", "error", "forbidden"));
}

async function ensureDocumentAccess(session: SessionPayload, documentId: string) {
  const where = documentAccessWhere(session, documentId);
  const document = where ? await db.document.findFirst({ where, select: { id: true } }) : null;
  if (!document) redirect(path("belgeler", "error", "forbidden"));
}

async function ensureClientRecord(id?: string | null) {
  if (!id) return;
  const client = await db.user.findFirst({ where: { id, role: "CLIENT" }, select: { id: true } });
  if (!client) redirect(path("muvekkiller", "error", "forbidden"));
}

async function ensureUserManagementTarget(session: SessionPayload, id?: string | null, requestedRole?: Role, requestedActive?: boolean) {
  if (requestedRole && !canAssignRole(session.role, requestedRole)) redirect(path("kullanicilar", "error", "forbidden"));
  if (!id) return;

  const target = await db.user.findUnique({ where: { id }, select: { role: true, isActive: true } });
  if (!target || !canManageUserRecord(session.role, target.role)) redirect(path("kullanicilar", "error", "forbidden"));
  if (id === session.sub && ((requestedRole !== undefined && requestedRole !== target.role) || requestedActive === false)) {
    redirect(path("kullanicilar", "error", "forbidden"));
  }
}

function clean(value?: string | null, max = 2000) {
  const text = emptyToNull(value);
  return text ? sanitizePlainText(text, max) : null;
}

function optionalId(value?: string | null) {
  return emptyToNull(value);
}

async function ensureAssignableUser(userId?: string | null) {
  if (!userId) return;
  const user = await db.user.findFirst({
    where: { id: userId, isActive: true, role: { in: [Role.SUPER_ADMIN, Role.ADMIN, Role.LAWYER, Role.ASSISTANT] } },
    select: { id: true }
  });
  if (!user) throw new Error("invalid_assignment");
}

async function ensureOperationalCase(caseId?: string | null) {
  if (!caseId) return null;
  const clientCase = await db.clientCase.findUnique({ where: { id: caseId }, select: { id: true, clientId: true, isActive: true, status: true } });
  if (!clientCase || !isOperationalCase(clientCase)) throw new Error("case_not_operational");
  return clientCase;
}

async function ensureAppointmentSlotAvailable(input: {
  id?: string | null;
  preferredDate: Date;
  preferredTime: string;
  assignedLawyerId?: string | null;
  clientId?: string | null;
}) {
  if (!input.assignedLawyerId && !input.clientId) return;
  const range = calendarDayRange(input.preferredDate);
  const collision = await db.appointment.findFirst({
    where: {
      id: input.id ? { not: input.id } : undefined,
      preferredDate: { gte: range.start, lt: range.end },
      preferredTime: input.preferredTime,
      status: { in: [AppointmentStatus.PENDING, AppointmentStatus.APPROVED] },
      OR: [
        ...(input.assignedLawyerId ? [{ assignedLawyerId: input.assignedLawyerId }] : []),
        ...(input.clientId ? [{ clientId: input.clientId }] : [])
      ]
    },
    select: { id: true }
  });
  if (collision) throw new Error("appointment_collision");
}

export async function updateLeadAdminAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = leadAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("leads", "error", "validation"));
  await ensureLeadAccess(session, parsed.data.id);

  try {
    const current = await db.lead.findUnique({
      where: { id: parsed.data.id },
      select: { status: true, convertedClientId: true, convertedAppointmentId: true, convertedCaseId: true }
    });
    if (!current) throw new Error("lead_not_found");
    assertTransition(current.status, parsed.data.status, canTransitionLeadStatus);
    if (parsed.data.status === "appointment_scheduled" && !current.convertedAppointmentId) throw new Error("missing_conversion_link");
    if (parsed.data.status === "client_converted" && !current.convertedClientId) throw new Error("missing_conversion_link");
    if (parsed.data.status === "case_opened" && !current.convertedCaseId) throw new Error("missing_conversion_link");
    const assignedUserId = session.role === "LAWYER" ? session.sub : optionalId(parsed.data.assignedUserId);
    await ensureAssignableUser(assignedUserId);
    const lead = await db.lead.update({
      where: { id: parsed.data.id },
      data: {
        status: parsed.data.status,
        urgency: parsed.data.urgency,
        assignedUserId,
        internalNote: clean(parsed.data.internalNote, 4000)
      }
    });
    await audit(session, "lead.update", "Lead", lead.id, { status: lead.status, urgency: lead.urgency });
  } catch {
    redirect(path("leads", "error", "save"));
  }

  revalidatePath("/admin/leads");
  redirect(path("leads", "success", "updated", `&detail=${parsed.data.id}`));
}

export async function convertLeadToClientAction(formData: FormData) {
  const session = await requireCaseManager();
  const leadId = String(formData.get("leadId") ?? "");
  if (!leadId) redirect(path("leads", "error", "validation"));
  await ensureLeadAccess(session, leadId);

  try {
    const result = await convertLeadToClientRecord(db, leadId);
    if (!result.idempotent) {
      await trackConversionEvent({ stage: "client", entityType: "User", entityId: result.client.id, metadata: { leadId } });
      await audit(session, "lead.convert.client", "Lead", leadId, { clientId: result.client.id });
    }
  } catch {
    redirect(path("leads", "error", "save"));
  }

  revalidatePath("/admin/leads");
  revalidatePath("/admin/muvekkiller");
  redirect(path("leads", "success", "client", `&detail=${leadId}`));
}

export async function convertLeadToAppointmentAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = leadAppointmentSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("leads", "error", "validation"));
  await ensureLeadAccess(session, parsed.data.leadId);

  try {
    const slot = assertFutureAppointment(parsed.data.preferredDate, parsed.data.preferredTime);
    const assignedLawyerId = session.role === "LAWYER" ? session.sub : optionalId(parsed.data.assignedLawyerId);
    await ensureAssignableUser(assignedLawyerId);
    await ensureAppointmentSlotAvailable({ preferredDate: slot.date, preferredTime: slot.time, assignedLawyerId });
    const result = await convertLeadToAppointmentRecord(db, {
      leadId: parsed.data.leadId,
      appointmentType: parsed.data.appointmentType,
      preferredDate: slot.date,
      preferredTime: slot.time,
      assignedLawyerId,
      adminNote: clean(parsed.data.adminNote, 1000)
    });
    if (!result.idempotent) {
      await trackConversionEvent({ stage: "appointment", entityType: "Appointment", entityId: result.appointment.id, metadata: { leadId: parsed.data.leadId } });
      await audit(session, "lead.convert.appointment", "Lead", parsed.data.leadId, { appointmentId: result.appointment.id });
    }
  } catch {
    redirect(path("leads", "error", "save"));
  }

  revalidatePath("/admin/leads");
  revalidatePath("/admin/randevular");
  redirect(path("leads", "success", "appointment", `&detail=${parsed.data.leadId}`));
}

export async function convertLeadToCaseAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = leadCaseSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("leads", "error", "validation"));
  await ensureLeadAccess(session, parsed.data.leadId);

  try {
    const assignedLawyerId = session.role === "LAWYER" ? session.sub : optionalId(parsed.data.assignedLawyerId);
    await ensureAssignableUser(assignedLawyerId);
    const result = await convertLeadToCaseRecord(db, {
      leadId: parsed.data.leadId,
      title: sanitizePlainText(parsed.data.title, 180),
      assignedLawyerId,
      courtName: clean(parsed.data.courtName, 160),
      caseNumber: clean(parsed.data.caseNumber, 120),
      opposingParty: clean(parsed.data.opposingParty, 160),
      description: sanitizePlainText(parsed.data.description, 5000),
      nextHearingDate: parsed.data.nextHearingDate ? parseCalendarDate(parsed.data.nextHearingDate) : null,
      notes: clean(parsed.data.notes, 4000)
    });
    if (!result.idempotent) {
      await trackConversionEvent({ stage: "client", entityType: "User", entityId: result.clientId, metadata: { leadId: parsed.data.leadId } });
      await trackConversionEvent({ stage: "active_case", entityType: "ClientCase", entityId: result.clientCase.id, metadata: { leadId: parsed.data.leadId, status: result.clientCase.status } });
      await audit(session, "lead.convert.case", "Lead", parsed.data.leadId, { caseId: result.clientCase.id, clientId: result.clientId });
    }
  } catch {
    redirect(path("leads", "error", "save"));
  }

  revalidatePath("/admin/leads");
  revalidatePath("/admin/dosyalar");
  redirect(path("leads", "success", "case", `&detail=${parsed.data.leadId}`));
}

export async function upsertAppointmentAdminAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = appointmentAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("randevular", "error", "validation"));
  if (parsed.data.id) await ensureAppointmentAccess(session, parsed.data.id);
  await ensureClientAccess(session, optionalId(parsed.data.clientId));
  await ensureLeadAccess(session, optionalId(parsed.data.leadId) ?? "");

  try {
    const existing = parsed.data.id
      ? await db.appointment.findUnique({ where: { id: parsed.data.id }, select: { status: true } })
      : null;
    if (parsed.data.id && !existing) throw new Error("appointment_not_found");
    if (existing) assertTransition(existing.status, parsed.data.status, canTransitionAppointmentStatus);
    const activeStatus = parsed.data.status === AppointmentStatus.PENDING || parsed.data.status === AppointmentStatus.APPROVED;
    const slot = activeStatus
      ? assertFutureAppointment(parsed.data.preferredDate, parsed.data.preferredTime)
      : appointmentSlot(parsed.data.preferredDate, parsed.data.preferredTime);
    const assignedLawyerId = session.role === "LAWYER" ? session.sub : optionalId(parsed.data.assignedLawyerId);
    const clientId = optionalId(parsed.data.clientId);
    const leadId = optionalId(parsed.data.leadId);
    await ensureAssignableUser(assignedLawyerId);
    if (clientId && leadId) {
      const lead = await db.lead.findUnique({ where: { id: leadId }, select: { convertedClientId: true } });
      if (!lead || (lead.convertedClientId && lead.convertedClientId !== clientId)) throw new Error("invalid_relation");
    }
    if (activeStatus) {
      await ensureAppointmentSlotAvailable({ id: parsed.data.id, preferredDate: slot.date, preferredTime: slot.time, assignedLawyerId, clientId });
    }
    const data = {
      fullName: sanitizePlainText(parsed.data.fullName, 120),
      phone: normalizePhone(parsed.data.phone) ?? sanitizePlainText(parsed.data.phone, 40),
      email: normalizeEmail(parsed.data.email),
      appointmentType: parsed.data.appointmentType,
      preferredDate: slot.date,
      preferredTime: slot.time,
      legalCategory: sanitizePlainText(parsed.data.legalCategory, 120),
      status: parsed.data.status,
      assignedLawyerId,
      clientId,
      leadId,
      note: clean(parsed.data.note, 2000),
      adminNote: clean(parsed.data.adminNote, 2000)
    };

    const appointment = parsed.data.id
      ? await db.appointment.update({ where: { id: parsed.data.id }, data })
      : await db.appointment.create({ data });
    if (!parsed.data.id) {
      await trackConversionEvent({ stage: "appointment", entityType: "Appointment", entityId: appointment.id, metadata: { legalCategory: appointment.legalCategory } });
    }
    await audit(session, parsed.data.id ? "appointment.update" : "appointment.create.admin", "Appointment", appointment.id, { status: appointment.status });
  } catch {
    redirect(path("randevular", "error", "save"));
  }

  revalidatePath("/admin/randevular");
  redirect(path("randevular", "success", parsed.data.id ? "updated" : "created", parsed.data.id ? `&detail=${parsed.data.id}` : ""));
}

export async function updateAppointmentStatusAdminAction(formData: FormData) {
  const session = await requireCaseManager();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "") as AppointmentStatus;
  if (!id || !Object.values(AppointmentStatus).includes(status)) redirect(path("randevular", "error", "validation"));
  await ensureAppointmentAccess(session, id);

  const current = await db.appointment.findUnique({ where: { id }, select: { status: true } });
  if (!current) redirect(path("randevular", "error", "forbidden"));
  if (!canTransitionAppointmentStatus(current.status, status)) redirect(path("randevular", "error", "transition"));
  const appointment = current.status === status
    ? await db.appointment.findUniqueOrThrow({ where: { id } })
    : await db.appointment.update({ where: { id }, data: { status, adminNote: clean(String(formData.get("adminNote") ?? ""), 1000) } });
  if (current.status !== status && status === AppointmentStatus.APPROVED) {
    await queueEmailEvent({
      eventType: "appointment_approved",
      recipient: appointment.email,
      entityType: "Appointment",
      entityId: appointment.id,
      subject: "Randevu onayı",
      payload: { fullName: appointment.fullName, preferredDate: appointment.preferredDate, preferredTime: appointment.preferredTime }
    });
  }
  await audit(session, "appointment.status.update", "Appointment", id, { status });
  revalidatePath("/admin/randevular");
  redirect(path("randevular", "success", "status", `&detail=${id}`));
}

export async function upsertClientAdminAction(formData: FormData) {
  const session = await requireCaseManager();
  if (session.role === "LAWYER") redirect(path("muvekkiller", "error", "forbidden"));
  const parsed = clientAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("muvekkiller", "error", "validation"));
  await ensureClientRecord(optionalId(parsed.data.id));

  try {
    const email = normalizeEmail(parsed.data.email);
    if (!email) throw new Error("invalid_email");
    const data: Prisma.UserUncheckedUpdateInput = {
      name: sanitizePlainText(parsed.data.name, 120),
      email,
      phone: normalizePhone(parsed.data.phone),
      city: clean(parsed.data.city, 80),
      district: clean(parsed.data.district, 80),
      address: clean(parsed.data.address, 1000),
      identityMasked: clean(parsed.data.identityMasked, 80),
      notes: clean(parsed.data.notes, 4000),
      clientStatus: parsed.data.clientStatus,
      role: Role.CLIENT,
      isActive: parsed.data.clientStatus !== "inactive"
    };
    if (parsed.data.password) data.passwordHash = await hashPassword(parsed.data.password);

    const client = parsed.data.id
      ? await db.user.update({ where: { id: parsed.data.id }, data })
      : await db.user.create({ data: data as Prisma.UserUncheckedCreateInput });
    if (!parsed.data.id) {
      await trackConversionEvent({ stage: "client", entityType: "User", entityId: client.id, metadata: { source: "admin" } });
    }
    await audit(session, parsed.data.id ? "client.update" : "client.create", "User", client.id);
  } catch {
    redirect(path("muvekkiller", "error", "save"));
  }

  revalidatePath("/admin/muvekkiller");
  redirect(path("muvekkiller", "success", parsed.data.id ? "updated" : "created", parsed.data.id ? `&detail=${parsed.data.id}` : ""));
}

export async function deactivateClientAction(formData: FormData) {
  const session = await requireCaseManager();
  if (session.role === "LAWYER") redirect(path("muvekkiller", "error", "forbidden"));
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(path("muvekkiller", "error", "validation"));
  await ensureClientRecord(id);
  await db.user.update({ where: { id }, data: { isActive: false, clientStatus: "inactive" } });
  await audit(session, "client.deactivate", "User", id);
  revalidatePath("/admin/muvekkiller");
  redirect(path("muvekkiller", "success", "archived"));
}

export async function upsertCaseAdminAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = caseAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("dosyalar", "error", "validation"));
  if (parsed.data.id) await ensureCaseAccess(session, parsed.data.id);
  await ensureClientAccess(session, parsed.data.clientId);
  await ensureLeadAccess(session, optionalId(parsed.data.leadId) ?? "");

  try {
    const existing = parsed.data.id
      ? await db.clientCase.findUnique({ where: { id: parsed.data.id }, select: { clientId: true, status: true } })
      : null;
    if (parsed.data.id && !existing) throw new Error("case_not_found");
    if (existing && existing.clientId !== parsed.data.clientId) throw new Error("case_client_change_forbidden");
    if (existing) assertTransition(existing.status, parsed.data.status, canTransitionCaseStatus);
    if ((parsed.data.status === CaseStatus.CLOSED) !== !parsed.data.isActive) throw new Error("case_status_mismatch");
    const assignedLawyerId = session.role === "LAWYER" ? session.sub : optionalId(parsed.data.assignedLawyerId);
    await ensureAssignableUser(assignedLawyerId);
    const caseNumber = clean(parsed.data.caseNumber, 120);
    if (caseNumber) {
      const duplicate = await db.clientCase.findFirst({
        where: { caseNumber, id: parsed.data.id ? { not: parsed.data.id } : undefined },
        select: { id: true }
      });
      if (duplicate) throw new Error("duplicate_case_number");
    }
    const leadId = optionalId(parsed.data.leadId);
    if (leadId) {
      const lead = await db.lead.findUnique({ where: { id: leadId }, select: { convertedClientId: true } });
      if (!lead || (lead.convertedClientId && lead.convertedClientId !== parsed.data.clientId)) throw new Error("invalid_relation");
    }
    const data = {
      clientId: parsed.data.clientId,
      title: sanitizePlainText(parsed.data.title, 180),
      category: sanitizePlainText(parsed.data.category, 120),
      status: parsed.data.status,
      assignedLawyerId,
      leadId,
      description: sanitizePlainText(parsed.data.description, 5000),
      courtName: clean(parsed.data.courtName, 160),
      caseNumber,
      opposingParty: clean(parsed.data.opposingParty, 160),
      nextHearingDate: parsed.data.nextHearingDate ? parseCalendarDate(parsed.data.nextHearingDate) : null,
      notes: clean(parsed.data.notes, 4000),
      isActive: parsed.data.isActive
    };
    const clientCase = parsed.data.id
      ? await db.clientCase.update({ where: { id: parsed.data.id }, data })
      : await db.clientCase.create({ data });
    if (!parsed.data.id) {
      await trackConversionEvent({ stage: "active_case", entityType: "ClientCase", entityId: clientCase.id, metadata: { status: clientCase.status } });
    }
    await audit(session, parsed.data.id ? "case.update" : "case.create", "ClientCase", clientCase.id, { status: clientCase.status });
  } catch {
    redirect(path("dosyalar", "error", "save"));
  }

  revalidatePath("/admin/dosyalar");
  redirect(path("dosyalar", "success", parsed.data.id ? "updated" : "created", parsed.data.id ? `&detail=${parsed.data.id}` : ""));
}

export async function archiveCaseAction(formData: FormData) {
  const session = await requireCaseManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(path("dosyalar", "error", "validation"));
  await ensureCaseAccess(session, id);
  await db.clientCase.update({ where: { id }, data: { isActive: false, status: CaseStatus.CLOSED } });
  await audit(session, "case.archive", "ClientCase", id);
  revalidatePath("/admin/dosyalar");
  redirect(path("dosyalar", "success", "archived"));
}

export async function updateDocumentAdminAction(formData: FormData) {
  const session = await requireCaseManager();
  const parsed = documentAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("belgeler", "error", "validation"));
  await ensureDocumentAccess(session, parsed.data.id);
  await ensureClientAccess(session, optionalId(parsed.data.clientId));
  await ensureCaseAccess(session, optionalId(parsed.data.caseId) ?? "");
  await ensureLeadAccess(session, optionalId(parsed.data.leadId) ?? "");
  if (session.role === "LAWYER" && !optionalId(parsed.data.caseId) && !optionalId(parsed.data.leadId)) {
    redirect(path("belgeler", "error", "forbidden"));
  }

  try {
    const existing = await db.document.findUnique({ where: { id: parsed.data.id }, select: { caseId: true, clientId: true } });
    if (!existing) throw new Error("document_not_found");
    const caseId = optionalId(parsed.data.caseId);
    const clientId = optionalId(parsed.data.clientId);
    if (caseId && caseId !== existing.caseId) {
      const targetCase = await ensureOperationalCase(caseId);
      if (clientId && targetCase?.clientId !== clientId) throw new Error("invalid_relation");
    }
    const document = await db.document.update({
      where: { id: parsed.data.id },
      data: {
        leadId: optionalId(parsed.data.leadId),
        clientId,
        caseId,
        documentType: sanitizePlainText(parsed.data.documentType, 100),
        aiExtractedSummary: clean(parsed.data.aiExtractedSummary, 4000),
        notes: clean(parsed.data.notes, 4000),
        isActive: parsed.data.isActive
      }
    });
    await audit(session, "document.update", "Document", document.id);
  } catch {
    redirect(path("belgeler", "error", "save"));
  }

  revalidatePath("/admin/belgeler");
  redirect(path("belgeler", "success", "updated", `&detail=${parsed.data.id}`));
}

export async function archiveDocumentAction(formData: FormData) {
  const session = await requireCaseManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(path("belgeler", "error", "validation"));
  await ensureDocumentAccess(session, id);
  await db.document.update({ where: { id }, data: { isActive: false } });
  await audit(session, "document.archive", "Document", id);
  revalidatePath("/admin/belgeler");
  redirect(path("belgeler", "success", "archived"));
}

export async function updateAIConversationAdminAction(formData: FormData) {
  const session = await requireIntakeManager();
  const parsed = aiConversationAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("ai-gorusmeleri", "error", "validation"));

  try {
    await db.aIConversation.update({
      where: { id: parsed.data.id },
      data: {
        status: parsed.data.status,
        urgencyLevel: parsed.data.urgencyLevel,
        hasDeadlineRisk: parsed.data.hasDeadlineRisk,
        internalNote: clean(parsed.data.internalNote, 4000)
      }
    });
    await audit(session, "aiConversation.update", "AIConversation", parsed.data.id, { status: parsed.data.status });
  } catch {
    redirect(path("ai-gorusmeleri", "error", "save"));
  }

  revalidatePath("/admin/ai-gorusmeleri");
  redirect(path("ai-gorusmeleri", "success", "updated", `&detail=${parsed.data.id}`));
}

export async function convertAIConversationToLeadAction(formData: FormData) {
  const session = await requireIntakeManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(path("ai-gorusmeleri", "error", "validation"));

  try {
    const conversation = await db.aIConversation.findUnique({ where: { id }, include: { messages: true } });
    if (!conversation) throw new Error("Görüşme bulunamadı.");
    const firstUserMessage = conversation.messages.find((message) => message.role === "user")?.content ?? conversation.summary ?? "";
    const lead = await db.lead.create({
      data: {
        fullName: "AI görüşmesi",
        phone: "Belirtilmedi",
        email: null,
        city: "Belirtilmedi",
        category: conversation.category,
        summary: sanitizePlainText(firstUserMessage || conversation.summary || "AI görüşmesinden oluşturuldu.", 4000),
        urgency: conversation.urgencyLevel,
        leadScore: conversation.leadScore,
        qualification: (conversation.qualification ?? undefined) as Prisma.InputJsonValue | undefined,
        sourcePath: conversation.sourcePath,
        aiConversationId: conversation.id,
        status: "new",
        internalNote: clean(conversation.internalNote, 4000),
        kvkkConsent: conversation.consentAccepted,
        legalDisclaimerConsent: conversation.consentAccepted
      }
    });
    await db.aIConversation.update({ where: { id }, data: { leadId: lead.id, status: "closed" } });
    await trackConversionEvent({ stage: "lead", sourcePath: conversation.sourcePath, entityType: "Lead", entityId: lead.id, metadata: { aiConversationId: id, leadScore: conversation.leadScore } });
    await queueEmailEvent({
      eventType: "lead_created",
      entityType: "Lead",
      entityId: lead.id,
      subject: "AI görüşmesinden yeni lead",
      payload: { category: lead.category, leadScore: lead.leadScore }
    });
    await audit(session, "aiConversation.convert.lead", "AIConversation", id, { leadId: lead.id });
  } catch {
    redirect(path("ai-gorusmeleri", "error", "save"));
  }

  revalidatePath("/admin/ai-gorusmeleri");
  revalidatePath("/admin/leads");
  redirect(path("ai-gorusmeleri", "success", "lead", `&detail=${id}`));
}

export async function convertAIConversationToAppointmentAction(formData: FormData) {
  const session = await requireIntakeManager();
  const id = String(formData.get("id") ?? "");
  const preferredDate = String(formData.get("preferredDate") ?? "");
  const preferredTime = String(formData.get("preferredTime") ?? "");
  if (!id || !preferredDate || !preferredTime) redirect(path("ai-gorusmeleri", "error", "validation"));

  try {
    const conversation = await db.aIConversation.findUnique({ where: { id } });
    if (!conversation) throw new Error("Görüşme bulunamadı.");
    const appointment = await db.appointment.create({
      data: {
        fullName: "AI görüşmesi",
        phone: "Belirtilmedi",
        appointmentType: AppointmentType.PHONE,
        preferredDate: new Date(preferredDate),
        preferredTime: sanitizePlainText(preferredTime, 20),
        legalCategory: conversation.category,
        status: AppointmentStatus.PENDING,
        adminNote: conversation.summary
      }
    });
    await db.aIConversation.update({ where: { id }, data: { appointmentId: appointment.id } });
    await trackConversionEvent({ stage: "appointment", sourcePath: conversation.sourcePath, entityType: "Appointment", entityId: appointment.id, metadata: { aiConversationId: id } });
    await audit(session, "aiConversation.convert.appointment", "AIConversation", id, { appointmentId: appointment.id });
  } catch {
    redirect(path("ai-gorusmeleri", "error", "save"));
  }

  revalidatePath("/admin/ai-gorusmeleri");
  revalidatePath("/admin/randevular");
  redirect(path("ai-gorusmeleri", "success", "appointment", `&detail=${id}`));
}

export async function upsertUserAdminAction(formData: FormData) {
  const session = await requireUserManager();
  const parsed = userAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("kullanicilar", "error", "validation"));
  await ensureUserManagementTarget(session, optionalId(parsed.data.id), parsed.data.role, parsed.data.isActive);

  try {
    const data: Prisma.UserUncheckedUpdateInput = {
      name: sanitizePlainText(parsed.data.name, 120),
      email: parsed.data.email,
      phone: clean(parsed.data.phone, 40),
      role: parsed.data.role,
      isActive: parsed.data.isActive
    };
    if (parsed.data.password) data.passwordHash = await hashPassword(parsed.data.password);
    const user = parsed.data.id
      ? await db.user.update({ where: { id: parsed.data.id }, data })
      : await db.user.create({ data: data as Prisma.UserUncheckedCreateInput });

    if (["LAWYER", "ADMIN", "SUPER_ADMIN"].includes(parsed.data.role)) {
      await db.lawyerProfile.upsert({
        where: { userId: user.id },
        update: {
          title: clean(parsed.data.lawyerTitle, 120) ?? "Avukat",
          bio: clean(parsed.data.lawyerBio, 3000) ?? "Profil bilgisi daha sonra güncellenecektir.",
          barAssociation: clean(parsed.data.barAssociation, 160) ?? "Baro bilgisi eklenecektir.",
          barNumber: clean(parsed.data.barNumber, 80),
          tbbNumber: clean(parsed.data.tbbNumber, 80),
          specialties: splitLines(parsed.data.specialtiesText) as Prisma.InputJsonValue,
          isPublished: parsed.data.lawyerPublished
        },
        create: {
          userId: user.id,
          title: clean(parsed.data.lawyerTitle, 120) ?? "Avukat",
          bio: clean(parsed.data.lawyerBio, 3000) ?? "Profil bilgisi daha sonra güncellenecektir.",
          barAssociation: clean(parsed.data.barAssociation, 160) ?? "Baro bilgisi eklenecektir.",
          barNumber: clean(parsed.data.barNumber, 80),
          tbbNumber: clean(parsed.data.tbbNumber, 80),
          specialties: splitLines(parsed.data.specialtiesText) as Prisma.InputJsonValue,
          isPublished: parsed.data.lawyerPublished
        }
      });
    }

    await audit(session, parsed.data.id ? "user.update" : "user.create", "User", user.id, { role: user.role });
  } catch {
    redirect(path("kullanicilar", "error", "save"));
  }

  revalidatePath("/admin/kullanicilar");
  redirect(path("kullanicilar", "success", parsed.data.id ? "updated" : "created", parsed.data.id ? `&detail=${parsed.data.id}` : ""));
}

export async function resetUserPasswordAction(formData: FormData) {
  const session = await requireUserManager();
  const parsed = passwordResetSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(path("kullanicilar", "error", "validation"));
  await ensureUserManagementTarget(session, parsed.data.id);

  await db.user.update({ where: { id: parsed.data.id }, data: { passwordHash: await hashPassword(parsed.data.password) } });
  await audit(session, "user.password.reset", "User", parsed.data.id);
  revalidatePath("/admin/kullanicilar");
  redirect(path("kullanicilar", "success", "password", `&detail=${parsed.data.id}`));
}

export async function deactivateUserAction(formData: FormData) {
  const session = await requireUserManager();
  const id = String(formData.get("id") ?? "");
  if (!id || id === session.sub) redirect(path("kullanicilar", "error", "validation"));
  await ensureUserManagementTarget(session, id, undefined, false);
  await db.user.update({ where: { id }, data: { isActive: false } });
  await audit(session, "user.deactivate", "User", id);
  revalidatePath("/admin/kullanicilar");
  redirect(path("kullanicilar", "success", "archived"));
}

export async function updateClientProfileAction(formData: FormData) {
  const session = await requireClientSession("/panel/profilim");
  if (await isPresentationRequest()) redirect("/panel/profilim?error=presentation");
  const parsed = profileUpdateSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect("/panel/profilim?error=validation");

  await db.user.update({
    where: { id: session.sub },
    data: {
      name: sanitizePlainText(parsed.data.name, 120),
      phone: clean(parsed.data.phone, 40),
      city: clean(parsed.data.city, 80),
      district: clean(parsed.data.district, 80),
      address: clean(parsed.data.address, 1000)
    }
  });
  await writeAuditLog({ actorId: session.sub, action: "client.profile.update", entityType: "User", entityId: session.sub });
  revalidatePath("/panel/profilim");
  redirect("/panel/profilim?success=updated");
}

export async function clientUploadDocumentAction(formData: FormData) {
  const session = await requireClientSession("/panel/belgelerim");
  if (await isPresentationRequest()) redirect("/panel/belgelerim?error=presentation");
  const parsed = clientDocumentUploadSchema.safeParse(toObject(formData));
  const file = formData.get("file");
  if (!parsed.success || !(file instanceof File) || file.size === 0) redirect("/panel/belgelerim?error=validation");
  const caseId = optionalId(parsed.data.caseId);
  if (caseId) {
    const ownedCase = await db.clientCase.findFirst({
      where: { id: caseId, clientId: session.sub, isActive: true, status: { not: CaseStatus.CLOSED } },
      select: { id: true }
    });
    if (!ownedCase) redirect("/panel/belgelerim?error=forbidden");
  }

  try {
    const document = await persistUploadedFile({
      provider: storageProvider,
      file,
      folder: "client-documents",
      persist: (stored) => db.$transaction(async (tx) => {
        const created = await tx.document.create({
          data: {
            clientId: session.sub,
            caseId,
            fileName: stored.fileName,
            fileUrl: stored.fileUrl,
            mimeType: stored.mimeType,
            size: stored.size,
            documentType: sanitizePlainText(parsed.data.documentType, 100),
            notes: clean(parsed.data.note, 1000)
          }
        });
        await createMockDocumentAnalysis(created, tx);
        await recordConsent({ type: ConsentType.KVKK, accepted: true }, tx);
        await recordConsent({ type: ConsentType.SPECIAL_CATEGORY_DATA, accepted: true }, tx);
        return created;
      }),
      onCleanupFailure: (stored) => writeAuditLog({
        actorId: session.sub,
        action: "client.document.upload.compensation.failed",
        entityType: "Document",
        metadata: { mimeType: stored.mimeType, size: stored.size }
      })
    });
    await Promise.all([
      writeAuditLog({ actorId: session.sub, action: "client.document.upload", entityType: "Document", entityId: document.id }),
      trackConversionEvent({ stage: "document_upload", entityType: "Document", entityId: document.id, metadata: { clientId: session.sub, caseId: document.caseId } }),
      queueEmailEvent({
        eventType: "document_uploaded",
        recipient: session.email,
        entityType: "Document",
        entityId: document.id,
        subject: "Belge yüklendi",
        payload: { fileName: document.fileName, documentType: document.documentType }
      })
    ]);
  } catch {
    redirect("/panel/belgelerim?error=upload");
  }

  revalidatePath("/panel/belgelerim");
  redirect("/panel/belgelerim?success=uploaded");
}

export async function clientCreateAppointmentAction(formData: FormData) {
  const session = await requireClientSession("/panel/randevularim");
  if (await isPresentationRequest()) redirect("/panel/randevularim?error=presentation");
  const parsed = clientAppointmentSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect("/panel/randevularim?error=validation");

  const user = await db.user.findUnique({ where: { id: session.sub } });
  if (!user) redirect("/giris");
  let slot: ReturnType<typeof assertFutureAppointment>;
  try {
    slot = assertFutureAppointment(parsed.data.preferredDate, parsed.data.preferredTime);
  } catch {
    redirect("/panel/randevularim?error=validation");
  }
  const legalCategory = sanitizePlainText(parsed.data.legalCategory, 120);
  let result: { appointment: Appointment; created: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const range = calendarDayRange(slot.date);
      const duplicate = await tx.appointment.findFirst({
        where: {
          clientId: session.sub,
          preferredDate: { gte: range.start, lt: range.end },
          preferredTime: slot.time,
          status: { in: [AppointmentStatus.PENDING, AppointmentStatus.APPROVED] }
        }
      });
      if (duplicate) return { appointment: duplicate, created: false };
      const appointment = await tx.appointment.create({
        data: {
          clientId: session.sub,
          fullName: user.name ?? session.email,
          phone: normalizePhone(user.phone) ?? "Belirtilmedi",
          email: normalizeEmail(user.email),
          appointmentType: parsed.data.appointmentType,
          preferredDate: slot.date,
          preferredTime: slot.time,
          legalCategory,
          note: clean(parsed.data.note, 2000),
          status: AppointmentStatus.PENDING
        }
      });
      await recordConsent({ type: ConsentType.KVKK, accepted: true }, tx);
      await recordConsent({ type: ConsentType.LEGAL_DISCLAIMER, accepted: true }, tx);
      return { appointment, created: true };
    });
  } catch {
    redirect("/panel/randevularim?error=save");
  }
  const { appointment, created } = result;
  if (created) await writeAuditLog({ actorId: session.sub, action: "client.appointment.create", entityType: "Appointment", entityId: appointment.id });
  if (created) await Promise.all([
    trackConversionEvent({ stage: "appointment", entityType: "Appointment", entityId: appointment.id, metadata: { clientId: session.sub } }),
    queueEmailEvent({
      eventType: "appointment_created",
      entityType: "Appointment",
      entityId: appointment.id,
      subject: "Yeni müvekkil paneli randevu talebi",
      payload: {
        fullName: appointment.fullName,
        legalCategory: appointment.legalCategory,
        preferredDate: appointment.preferredDate,
        preferredTime: appointment.preferredTime,
        email: appointment.email
      }
    })
  ]);
  revalidatePath("/panel/randevularim");
  redirect("/panel/randevularim?success=created");
}
