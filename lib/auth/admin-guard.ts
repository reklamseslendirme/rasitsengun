import "server-only";

import type { Role } from "@prisma/client";
import { redirect } from "next/navigation";
import { auth, type SessionPayload } from "@/lib/auth/session";
import { canAccessAdmin } from "@/lib/auth/roles";

type RoleCheck = (role?: Role | null) => boolean;

export async function requireAdminSession(nextPath = "/admin"): Promise<SessionPayload> {
  const session = await auth();
  if (!session || !canAccessAdmin(session.role)) {
    redirect(`/giris?next=${encodeURIComponent(nextPath)}`);
  }
  return session;
}

export async function requireAdminPermission(check: RoleCheck, nextPath: string, fallback = "/admin") {
  const session = await requireAdminSession(nextPath);
  if (!check(session.role)) redirect(fallback);
  return session;
}
