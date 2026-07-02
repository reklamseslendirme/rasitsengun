"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db/prisma";
import { verifyPassword } from "@/lib/auth/password";
import { setSessionCookie } from "@/lib/auth/session";
import { canAccessAdmin } from "@/lib/auth/roles";
import { writeAuditLog } from "@/lib/security/audit";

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
  const nextPath = safeNextPath(parsed.data.next);
  const canUseNext =
    nextPath &&
    ((isPathWithin(nextPath, "/admin") && canAccessAdmin(user.role)) ||
      (isPathWithin(nextPath, "/panel") && user.role === "CLIENT"));

  redirect(canUseNext ? nextPath : defaultPath);
}

function loginErrorPath(next?: string) {
  const params = new URLSearchParams({ error: "invalid" });
  const nextPath = safeNextPath(next);
  if (nextPath) params.set("next", nextPath);
  return `/giris?${params.toString()}`;
}

function safeNextPath(next?: string) {
  if (!next) return "";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "";
  if (next.startsWith("/giris")) return "";
  return next;
}

function isPathWithin(path: string, prefix: "/admin" | "/panel") {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}
