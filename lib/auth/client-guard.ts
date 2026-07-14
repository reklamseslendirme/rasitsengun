import "server-only";

import { redirect } from "next/navigation";
import { auth, type SessionPayload } from "@/lib/auth/session";
import { canAccessAdmin } from "@/lib/auth/roles";

export async function requireClientSession(nextPath = "/panel"): Promise<SessionPayload> {
  const session = await auth();
  if (!session) redirect(`/giris?next=${encodeURIComponent(nextPath)}`);
  if (session.role !== "CLIENT") redirect(canAccessAdmin(session.role) ? "/admin" : "/giris");
  return session;
}
