import { AppointmentStatus, AppointmentType, CaseStatus, Role, UrgencyLevel } from "@prisma/client";
import { z } from "zod";

const checkbox = z.preprocess((value) => value === "on" || value === true, z.boolean());
const optionalText = (max = 2000) => z.string().max(max).optional().or(z.literal(""));

export const leadAdminSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["new", "reviewing", "appointment_scheduled", "client_converted", "case_opened", "rejected", "closed"]),
  urgency: z.nativeEnum(UrgencyLevel),
  assignedUserId: optionalText(120),
  internalNote: optionalText(4000)
});

export const leadAppointmentSchema = z.object({
  leadId: z.string().min(1),
  appointmentType: z.nativeEnum(AppointmentType),
  preferredDate: z.string().min(8),
  preferredTime: z.string().min(2).max(20),
  assignedLawyerId: optionalText(120),
  adminNote: optionalText(1000)
});

export const leadCaseSchema = z.object({
  leadId: z.string().min(1),
  title: z.string().min(3).max(180),
  assignedLawyerId: optionalText(120),
  courtName: optionalText(160),
  caseNumber: optionalText(120),
  opposingParty: optionalText(160),
  description: z.string().min(10).max(5000),
  nextHearingDate: optionalText(40),
  notes: optionalText(4000)
});

export const appointmentAdminSchema = z.object({
  id: optionalText(120),
  fullName: z.string().min(3).max(120),
  phone: z.string().min(7).max(40),
  email: z.string().email().optional().or(z.literal("")),
  appointmentType: z.nativeEnum(AppointmentType),
  preferredDate: z.string().min(8),
  preferredTime: z.string().min(2).max(20),
  legalCategory: z.string().min(2).max(120),
  status: z.nativeEnum(AppointmentStatus),
  assignedLawyerId: optionalText(120),
  clientId: optionalText(120),
  leadId: optionalText(120),
  note: optionalText(2000),
  adminNote: optionalText(2000)
});

export const clientAdminSchema = z.object({
  id: optionalText(120),
  name: z.string().min(3).max(120),
  email: z.string().email(),
  phone: optionalText(40),
  city: optionalText(80),
  district: optionalText(80),
  address: optionalText(1000),
  identityMasked: optionalText(80),
  notes: optionalText(4000),
  clientStatus: z.enum(["active", "inactive", "candidate"]).default("active"),
  password: z.string().min(8).max(120).optional().or(z.literal(""))
});

export const caseAdminSchema = z.object({
  id: optionalText(120),
  clientId: z.string().min(1),
  title: z.string().min(3).max(180),
  category: z.string().min(2).max(120),
  status: z.nativeEnum(CaseStatus),
  assignedLawyerId: optionalText(120),
  leadId: optionalText(120),
  description: z.string().min(10).max(5000),
  courtName: optionalText(160),
  caseNumber: optionalText(120),
  opposingParty: optionalText(160),
  nextHearingDate: optionalText(40),
  notes: optionalText(4000),
  isActive: checkbox.default(true)
});

export const documentAdminSchema = z.object({
  id: z.string().min(1),
  leadId: optionalText(120),
  clientId: optionalText(120),
  caseId: optionalText(120),
  documentType: z.string().min(2).max(100),
  aiExtractedSummary: optionalText(4000),
  notes: optionalText(4000),
  isActive: checkbox.default(true)
});

export const clientDocumentUploadSchema = z.object({
  documentType: z.string().min(2).max(100),
  caseId: optionalText(120),
  note: optionalText(1000),
  kvkkConsent: z.literal("on"),
  specialCategoryConsent: z.literal("on")
});

export const clientAppointmentSchema = z.object({
  appointmentType: z.nativeEnum(AppointmentType),
  preferredDate: z.string().min(8),
  preferredTime: z.string().min(2).max(20),
  legalCategory: z.string().min(2).max(120),
  note: optionalText(2000),
  kvkkConsent: z.literal("on"),
  legalDisclaimerConsent: z.literal("on")
});

export const profileUpdateSchema = z.object({
  name: z.string().min(3).max(120),
  phone: optionalText(40),
  city: optionalText(80),
  district: optionalText(80),
  address: optionalText(1000)
});

export const aiConversationAdminSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["open", "closed", "archived"]),
  urgencyLevel: z.nativeEnum(UrgencyLevel),
  hasDeadlineRisk: checkbox.default(false),
  internalNote: optionalText(4000)
});

export const userAdminSchema = z.object({
  id: optionalText(120),
  name: z.string().min(3).max(120),
  email: z.string().email(),
  phone: optionalText(40),
  role: z.nativeEnum(Role),
  isActive: checkbox.default(true),
  password: z.string().min(8).max(120).optional().or(z.literal("")),
  lawyerTitle: optionalText(120),
  lawyerBio: optionalText(3000),
  barAssociation: optionalText(160),
  barNumber: optionalText(80),
  tbbNumber: optionalText(80),
  specialtiesText: optionalText(1000),
  lawyerPublished: checkbox.default(false)
});

export const passwordResetSchema = z.object({
  id: z.string().min(1),
  password: z.string().min(8).max(120)
});

export function emptyToNull(value?: string | null) {
  return value && value.trim() ? value.trim() : null;
}

export function dateOrNull(value?: string | null) {
  return value && value.trim() ? new Date(value) : null;
}

export function splitLines(value?: string | null) {
  return (value ?? "")
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}
