import { z } from "zod";

const checkbox = z.preprocess((value) => value === "on" || value === true, z.boolean());
const optionalText = (max = 2000) => z.string().max(max).optional().or(z.literal(""));
const optionalId = z.string().optional().or(z.literal(""));
const slug = z.string().min(2).max(180).regex(/^[a-z0-9-]+$/);

export const taskAdminSchema = z.object({
  id: optionalId,
  title: z.string().min(3).max(180),
  description: optionalText(3000),
  status: z.enum(["open", "in_progress", "done", "cancelled"]).default("open"),
  priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  dueDate: optionalText(40),
  entityType: optionalText(80),
  entityId: optionalText(120),
  caseId: optionalId,
  leadId: optionalId,
  appointmentId: optionalId,
  assignedUserId: optionalId,
  returnPath: optionalText(240)
});

export const taskStatusSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["open", "in_progress", "done", "cancelled"]),
  returnPath: optionalText(240)
});

export const internalNoteAdminSchema = z.object({
  id: optionalId,
  content: z.string().min(2).max(5000),
  entityType: optionalText(80),
  entityId: optionalText(120),
  caseId: optionalId,
  leadId: optionalId,
  appointmentId: optionalId,
  clientId: optionalId,
  isPinned: checkbox.default(false),
  returnPath: optionalText(240)
});

export const hearingAdminSchema = z.object({
  id: optionalId,
  caseId: optionalId,
  title: z.string().min(3).max(180),
  courtName: optionalText(180),
  hearingDate: z.string().min(8).max(40),
  hearingTime: optionalText(20),
  status: z.enum(["scheduled", "postponed", "completed", "cancelled"]).default("scheduled"),
  notes: optionalText(3000),
  returnPath: optionalText(240)
});

export const hearingStatusSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["scheduled", "postponed", "completed", "cancelled"]),
  returnPath: optionalText(240)
});

export const notificationAdminSchema = z.object({
  id: optionalId,
  userId: z.string().min(1),
  title: z.string().min(2).max(180),
  body: z.string().min(2).max(2000),
  type: z.enum(["info", "success", "warning", "error"]).default("info"),
  priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  channel: z.enum(["in_app", "email", "sms"]).default("in_app"),
  entityType: optionalText(80),
  entityId: optionalText(120),
  actionUrl: optionalText(240),
  isArchived: checkbox.default(false),
  returnPath: optionalText(240)
});

export const notificationStatusSchema = z.object({
  id: z.string().min(1),
  action: z.enum(["read", "archive", "restore"]),
  returnPath: optionalText(240)
});

export const knowledgeSourceAdminSchema = z.object({
  id: optionalId,
  title: z.string().min(3).max(180),
  slug,
  sourceType: z.enum(["manual", "url", "document"]).default("manual"),
  category: optionalText(120),
  url: optionalText(300),
  status: z.enum(["draft", "published", "archived"]).default("draft"),
  summary: optionalText(3000),
  metadataText: optionalText(5000),
  returnPath: optionalText(240)
});

export const knowledgeChunkAdminSchema = z.object({
  id: optionalId,
  sourceId: z.string().min(1),
  title: optionalText(180),
  content: z.string().min(10).max(20000),
  order: z.coerce.number().int().min(0).max(100000).default(0),
  metadataText: optionalText(5000),
  returnPath: optionalText(240)
});

export const aiSettingAdminSchema = z.object({
  id: optionalId,
  key: z.string().min(2).max(120).regex(/^[a-z0-9._-]+$/),
  valueText: z.string().min(1).max(10000),
  group: z.string().min(2).max(80).default("ai"),
  isSecret: checkbox.default(false),
  returnPath: optionalText(240)
});

export const systemHealthAdminSchema = z.object({
  service: z.string().min(2).max(120),
  status: z.enum(["healthy", "warning", "down"]).default("healthy"),
  message: optionalText(1000),
  latencyMs: z.coerce.number().int().min(0).max(600000).optional().or(z.literal("")),
  metadataText: optionalText(5000),
  returnPath: optionalText(240)
});

export function emptyToNull(value?: string | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function dateOrNull(value?: string | null) {
  const text = emptyToNull(value);
  return text ? new Date(text) : null;
}
