import { AppointmentStatus, CaseStatus, Prisma, Role, type Lead, type PrismaClient } from "@prisma/client";
import { normalizeEmail, normalizePhone, WorkflowIntegrityError } from "@/lib/workflows/integrity";

export async function convertLeadToClientRecord(client: PrismaClient, leadId: string) {
  return client.$transaction(async (tx) => {
    const lead = await requireLead(tx, leadId);
    if (lead.convertedClientId) {
      const existing = await tx.user.findFirst({ where: { id: lead.convertedClientId, role: Role.CLIENT, isActive: true } });
      if (!existing) throw new WorkflowIntegrityError("broken_client_link");
      return { client: existing, idempotent: true };
    }
    if (lead.convertedCaseId) throw new WorkflowIntegrityError("broken_client_link");

    const target = await ensureClientForLead(tx, lead);
    const claimed = await tx.lead.updateMany({
      where: { id: lead.id, convertedClientId: null },
      data: { status: "client_converted", convertedClientId: target.id }
    });
    if (claimed.count !== 1) throw new WorkflowIntegrityError("lead_already_converted");
    return { client: target, idempotent: false };
  });
}

export async function convertLeadToAppointmentRecord(
  client: PrismaClient,
  input: {
    leadId: string;
    appointmentType: Prisma.AppointmentUncheckedCreateInput["appointmentType"];
    preferredDate: Date;
    preferredTime: string;
    assignedLawyerId?: string | null;
    adminNote?: string | null;
  }
) {
  return client.$transaction(async (tx) => {
    const lead = await requireLead(tx, input.leadId);
    if (lead.convertedAppointmentId) {
      const existing = await tx.appointment.findUnique({ where: { id: lead.convertedAppointmentId } });
      if (!existing) throw new WorkflowIntegrityError("broken_appointment_link");
      return { appointment: existing, idempotent: true };
    }

    const existing = await tx.appointment.findFirst({
      where: { leadId: lead.id, status: { in: [AppointmentStatus.PENDING, AppointmentStatus.APPROVED] } },
      orderBy: { createdAt: "asc" }
    });
    const appointment = existing ?? await tx.appointment.create({
      data: {
        fullName: lead.fullName,
        phone: normalizePhone(lead.phone) ?? lead.phone,
        email: normalizeEmail(lead.email),
        appointmentType: input.appointmentType,
        preferredDate: input.preferredDate,
        preferredTime: input.preferredTime,
        legalCategory: lead.category,
        status: AppointmentStatus.APPROVED,
        assignedLawyerId: input.assignedLawyerId ?? null,
        clientId: lead.convertedClientId,
        leadId: lead.id,
        adminNote: input.adminNote ?? null,
        note: lead.summary
      }
    });
    const claimed = await tx.lead.updateMany({
      where: { id: lead.id, convertedAppointmentId: null },
      data: {
        status: lead.convertedCaseId ? "case_opened" : lead.convertedClientId ? "client_converted" : "appointment_scheduled",
        convertedAppointmentId: appointment.id
      }
    });
    if (claimed.count !== 1) throw new WorkflowIntegrityError("lead_already_converted");
    return { appointment, idempotent: Boolean(existing) };
  });
}

export async function convertLeadToCaseRecord(
  client: PrismaClient,
  input: {
    leadId: string;
    title: string;
    assignedLawyerId?: string | null;
    courtName?: string | null;
    caseNumber?: string | null;
    opposingParty?: string | null;
    description: string;
    nextHearingDate?: Date | null;
    notes?: string | null;
  }
) {
  return client.$transaction(async (tx) => {
    const lead = await requireLead(tx, input.leadId);
    if (lead.convertedCaseId) {
      const existing = await tx.clientCase.findUnique({ where: { id: lead.convertedCaseId } });
      if (!existing) throw new WorkflowIntegrityError("broken_case_link");
      return { clientCase: existing, clientId: existing.clientId, idempotent: true };
    }

    const target = lead.convertedClientId
      ? await tx.user.findFirst({ where: { id: lead.convertedClientId, role: Role.CLIENT, isActive: true } })
      : await ensureClientForLead(tx, lead);
    if (!target) throw new WorkflowIntegrityError("broken_client_link");

    const existing = await tx.clientCase.findFirst({
      where: { leadId: lead.id, isActive: true, status: { not: CaseStatus.CLOSED } },
      orderBy: { createdAt: "asc" }
    });
    if (input.caseNumber) {
      const duplicateNumber = await tx.clientCase.findFirst({ where: { caseNumber: input.caseNumber, NOT: existing ? { id: existing.id } : undefined }, select: { id: true } });
      if (duplicateNumber) throw new WorkflowIntegrityError("duplicate_case_number");
    }
    const clientCase = existing ?? await tx.clientCase.create({
      data: {
        clientId: target.id,
        title: input.title,
        category: lead.category,
        status: CaseStatus.INTAKE,
        assignedLawyerId: input.assignedLawyerId ?? null,
        leadId: lead.id,
        description: input.description,
        courtName: input.courtName ?? null,
        caseNumber: input.caseNumber ?? null,
        opposingParty: input.opposingParty ?? null,
        nextHearingDate: input.nextHearingDate ?? null,
        notes: input.notes ?? null
      }
    });
    const claimed = await tx.lead.updateMany({
      where: { id: lead.id, convertedCaseId: null },
      data: { status: "case_opened", convertedClientId: target.id, convertedCaseId: clientCase.id }
    });
    if (claimed.count !== 1) throw new WorkflowIntegrityError("lead_already_converted");
    return { clientCase, clientId: target.id, idempotent: Boolean(existing) };
  });
}

async function requireLead(tx: Prisma.TransactionClient, leadId: string) {
  const lead = await tx.lead.findUnique({ where: { id: leadId } });
  if (!lead) throw new WorkflowIntegrityError("lead_not_found");
  return lead;
}

async function ensureClientForLead(tx: Prisma.TransactionClient, lead: Lead) {
  const email = normalizeEmail(lead.email) ?? `lead-${lead.id}@local.invalid`;
  const phone = normalizePhone(lead.phone) ?? lead.phone;
  const existing = await tx.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.role !== Role.CLIENT) throw new WorkflowIntegrityError("client_email_conflict");
    const existingPhone = normalizePhone(existing.phone);
    if (existingPhone && phone && existingPhone !== phone) throw new WorkflowIntegrityError("client_identity_conflict");
    return tx.user.update({
      where: { id: existing.id },
      data: {
        name: lead.fullName,
        phone,
        city: lead.city,
        district: lead.district,
        notes: existing.notes || lead.summary,
        clientStatus: "active",
        isActive: true
      }
    });
  }

  return tx.user.create({
    data: {
      name: lead.fullName,
      email,
      phone,
      city: lead.city,
      district: lead.district,
      notes: lead.summary,
      role: Role.CLIENT,
      clientStatus: "active"
    }
  });
}
