"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { db } from "@/lib/db/prisma";
import { verifyPassword } from "@/lib/auth/password";
import { setSessionCookie } from "@/lib/auth/session";
import { canAccessAdmin } from "@/lib/auth/roles";
import { isPathWithin, safeInternalRedirectPath } from "@/lib/auth/redirects";
import { writeAuditLog } from "@/lib/security/audit";
import { checkRateLimit } from "@/lib/security/rate-limit";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  next: z.string().optional()
});

export async function loginAction(formData: FormData) {
  const rawNext = typeof formData.get("next") === "string" ? String(formData.get("next")) : "";
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: rawNext
  });

  if (!parsed.success) {
    redirect(loginErrorPath(rawNext));
  }

  const headerStore = await headers();
  const ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() || headerStore.get("x-real-ip") || "unknown";
  const rate = checkRateLimit(`login:${ip}:${parsed.data.email.toLowerCase()}`, 8, 10 * 60_000);
  if (!rate.allowed) redirect(loginErrorPath(parsed.data.next));

  const user = await db.user.findUnique({
    where: { email: parsed.data.email }
  });

  if (!user?.passwordHash || !user.isActive) {
    redirect(loginErrorPath(parsed.data.next));
  }

  const isValid = await verifyPassword(parsed.data.password, user.passwordHash);
  if (!isValid) {
    redirect(loginErrorPath(parsed.data.next));
  }

  await setSessionCookie({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role
  });

  await writeAuditLog({
    actorId: user.id,
    action: "auth.login",
    entityType: "User",
    entityId: user.id
  });

  const defaultPath = canAccessAdmin(user.role) ? "/admin" : "/panel";
  const nextPath = safeInternalRedirectPath(parsed.data.next, ["/admin", "/panel"]);
  const canUseNext =
    nextPath &&
    ((isPathWithin(nextPath, "/admin") && canAccessAdmin(user.role)) ||
      (isPathWithin(nextPath, "/panel") && user.role === "CLIENT"));

  redirect(canUseNext ? nextPath : defaultPath);
}

function loginErrorPath(next?: string) {
  const params = new URLSearchParams({ error: "invalid" });
  const nextPath = safeInternalRedirectPath(next, ["/admin", "/panel"]);
  if (nextPath) params.set("next", nextPath);
  return `/giris?${params.toString()}`;
}
