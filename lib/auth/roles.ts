import type { Role } from "@prisma/client";

export const adminRoles: Role[] = ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR"];

export function canAccessAdmin(role?: Role | null) {
  return Boolean(role && adminRoles.includes(role));
}

export function canManageContent(role?: Role | null) {
  return Boolean(role && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role));
}

export function canManageAiContent(role?: Role | null) {
  return Boolean(role && ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR"].includes(role));
}

export function canManageCases(role?: Role | null) {
  return Boolean(role && ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT"].includes(role));
}

export function canManageUnassignedIntake(role?: Role | null) {
  return Boolean(role && ["SUPER_ADMIN", "ADMIN", "ASSISTANT"].includes(role));
}

export function canManageUsers(role?: Role | null) {
  return Boolean(role && ["SUPER_ADMIN", "ADMIN"].includes(role));
}

export function canAssignRole(actorRole: Role, targetRole: Role) {
  return actorRole === "SUPER_ADMIN" || (actorRole === "ADMIN" && targetRole !== "SUPER_ADMIN");
}

export function canManageUserRecord(actorRole: Role, targetRole: Role) {
  return actorRole === "SUPER_ADMIN" || (actorRole === "ADMIN" && targetRole !== "SUPER_ADMIN");
}
