import type { Prisma, Role } from "@prisma/client";
import { canManageCases } from "@/lib/auth/roles";

export type AccessSession = { sub: string; role: Role };

export function activeSessionUserWhere(session: { sub: string; email: string }): Prisma.UserWhereInput {
  return { id: session.sub, email: session.email, isActive: true };
}

export function caseAccessWhere(session: AccessSession, id: string): Prisma.ClientCaseWhereInput | null {
  if (session.role === "CLIENT") return { id, clientId: session.sub, isActive: true };
  if (session.role === "LAWYER") return { id, assignedLawyerId: session.sub };
  if (canManageCases(session.role)) return { id };
  return null;
}

export function appointmentAccessWhere(session: AccessSession, id: string): Prisma.AppointmentWhereInput | null {
  if (session.role === "CLIENT") return { id, clientId: session.sub };
  if (session.role === "LAWYER") return { id, assignedLawyerId: session.sub };
  if (canManageCases(session.role)) return { id };
  return null;
}

export function notificationAccessWhere(session: AccessSession, id: string): Prisma.NotificationWhereInput | null {
  if (session.role === "CLIENT" || session.role === "LAWYER") return { id, userId: session.sub };
  if (canManageCases(session.role)) return { id };
  return null;
}

export function documentAccessWhere(session: AccessSession, id: string): Prisma.DocumentWhereInput | null {
  if (session.role === "CLIENT") return { id, clientId: session.sub, isActive: true };
  if (session.role === "LAWYER") {
    return {
      id,
      OR: [
        { clientCase: { is: { assignedLawyerId: session.sub } } },
        { lead: { is: { assignedUserId: session.sub } } }
      ]
    };
  }
  if (canManageCases(session.role)) return { id };
  return null;
}

export function clientAccessWhere(session: AccessSession, id: string): Prisma.UserWhereInput | null {
  if (session.role === "CLIENT") return { id: session.sub, role: "CLIENT" };
  if (session.role === "LAWYER") {
    return {
      id,
      role: "CLIENT",
      OR: [
        { clientCases: { some: { assignedLawyerId: session.sub } } },
        { appointments: { some: { assignedLawyerId: session.sub } } }
      ]
    };
  }
  if (canManageCases(session.role)) return { id, role: "CLIENT" };
  return null;
}
