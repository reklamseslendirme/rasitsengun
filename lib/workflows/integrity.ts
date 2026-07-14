import { AppointmentStatus, CaseStatus, type Role } from "@prisma/client";
import { isPathWithin, safeInternalRedirectPath } from "@/lib/auth/redirects";

export const leadStatusValues = [
  "new",
  "reviewing",
  "appointment_scheduled",
  "client_converted",
  "case_opened",
  "rejected",
  "closed"
] as const;

export type LeadStatus = (typeof leadStatusValues)[number];
export type TaskStatus = "open" | "in_progress" | "done" | "cancelled";
export type HearingStatus = "scheduled" | "postponed" | "completed" | "cancelled";

export class WorkflowIntegrityError extends Error {
  constructor(public readonly code: string) {
    super("Workflow integrity validation failed.");
    this.name = "WorkflowIntegrityError";
  }
}

export function normalizeEmail(value?: string | null) {
  const email = value?.trim().toLowerCase();
  return email || null;
}

export function normalizePhone(value?: string | null) {
  const digits = (value ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10 && digits.startsWith("5")) return `+90${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+90${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("90")) return `+${digits}`;
  return digits.startsWith("00") ? `+${digits.slice(2)}` : `+${digits}`;
}

export function normalizeTime(value?: string | null) {
  const match = value?.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parseCalendarDate(value: string | Date) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new WorkflowIntegrityError("invalid_date");
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }

  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new WorkflowIntegrityError("invalid_date");
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    throw new WorkflowIntegrityError("invalid_date");
  }
  return date;
}

export function appointmentSlot(value: string | Date, timeValue: string) {
  const date = parseCalendarDate(value);
  const time = normalizeTime(timeValue);
  if (!time) throw new WorkflowIntegrityError("invalid_time");
  const [hour, minute] = time.split(":").map(Number);
  const startsAt = new Date(date);
  startsAt.setHours(hour, minute, 0, 0);
  return { date, time, startsAt };
}

export function assertFutureAppointment(value: string | Date, timeValue: string, now = new Date()) {
  const slot = appointmentSlot(value, timeValue);
  if (slot.startsAt.getTime() <= now.getTime()) throw new WorkflowIntegrityError("appointment_in_past");
  return slot;
}

export function calendarDayRange(value: string | Date) {
  const start = parseCalendarDate(value);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

export function canTransitionLeadStatus(current: string, next: string) {
  if (current === next) return true;
  if (!isLeadStatus(current) || !isLeadStatus(next)) return false;
  if (current === "closed" || current === "rejected" || current === "case_opened") return next === "closed";
  if (current === "client_converted") return next === "case_opened" || next === "closed";
  if (current === "appointment_scheduled") return ["client_converted", "case_opened", "closed"].includes(next);
  return true;
}

export function canTransitionAppointmentStatus(current: AppointmentStatus, next: AppointmentStatus) {
  if (current === next) return true;
  const allowed: Record<AppointmentStatus, AppointmentStatus[]> = {
    PENDING: [AppointmentStatus.APPROVED, AppointmentStatus.REJECTED, AppointmentStatus.CANCELLED],
    APPROVED: [AppointmentStatus.COMPLETED, AppointmentStatus.CANCELLED],
    REJECTED: [],
    COMPLETED: [],
    CANCELLED: []
  };
  return allowed[current].includes(next);
}

export function canTransitionCaseStatus(current: CaseStatus, next: CaseStatus) {
  if (current === next) return true;
  return current !== CaseStatus.CLOSED;
}

export function canTransitionTaskStatus(current: TaskStatus, next: TaskStatus) {
  if (current === next) return true;
  const allowed: Record<TaskStatus, TaskStatus[]> = {
    open: ["in_progress", "done", "cancelled"],
    in_progress: ["done", "cancelled"],
    done: [],
    cancelled: []
  };
  return allowed[current].includes(next);
}

export function canTransitionHearingStatus(current: HearingStatus, next: HearingStatus) {
  if (current === next) return true;
  const allowed: Record<HearingStatus, HearingStatus[]> = {
    scheduled: ["postponed", "completed", "cancelled"],
    postponed: ["scheduled", "completed", "cancelled"],
    completed: [],
    cancelled: []
  };
  return allowed[current].includes(next);
}

export function assertTransition<T extends string>(current: T, next: T, predicate: (from: T, to: T) => boolean) {
  if (!predicate(current, next)) throw new WorkflowIntegrityError("invalid_status_transition");
}

export function isOperationalCase(input: { isActive: boolean; status: CaseStatus }) {
  return input.isActive && input.status !== CaseStatus.CLOSED;
}

export function safeNotificationActionPath(value: string | null | undefined, targetRole: Role) {
  const raw = value?.trim();
  if (!raw) return null;
  const safe = safeInternalRedirectPath(raw);
  if (!safe) throw new WorkflowIntegrityError("invalid_notification_link");
  if (targetRole === "CLIENT" && !isPathWithin(safe, "/panel")) {
    throw new WorkflowIntegrityError("invalid_notification_link");
  }
  return safe;
}

export function isRecentDuplicateLead(
  existing: { phone: string; email: string | null; category: string; summary: string },
  input: { phone: string; email?: string | null; category: string; summary: string }
) {
  const sameContact =
    normalizePhone(existing.phone) === normalizePhone(input.phone) ||
    Boolean(normalizeEmail(existing.email) && normalizeEmail(existing.email) === normalizeEmail(input.email));
  return sameContact && comparable(existing.category) === comparable(input.category) && comparable(existing.summary) === comparable(input.summary);
}

export function isRecentDuplicateAppointment(
  existing: { phone: string; email: string | null; preferredDate: Date; preferredTime: string; legalCategory: string },
  input: { phone: string; email?: string | null; preferredDate: string | Date; preferredTime: string; legalCategory: string }
) {
  const sameContact =
    normalizePhone(existing.phone) === normalizePhone(input.phone) ||
    Boolean(normalizeEmail(existing.email) && normalizeEmail(existing.email) === normalizeEmail(input.email));
  const existingSlot = appointmentSlot(existing.preferredDate, existing.preferredTime);
  const inputSlot = appointmentSlot(input.preferredDate, input.preferredTime);
  return sameContact && existingSlot.startsAt.getTime() === inputSlot.startsAt.getTime() && comparable(existing.legalCategory) === comparable(input.legalCategory);
}

function isLeadStatus(value: string): value is LeadStatus {
  return (leadStatusValues as readonly string[]).includes(value);
}

function comparable(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}
