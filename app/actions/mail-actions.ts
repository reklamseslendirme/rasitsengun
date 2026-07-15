"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/session";
import { createMailProvider, getMailProviderStatus } from "@/lib/mail/provider";
import { writeAuditLog } from "@/lib/security/audit";
import { isPresentationRequest } from "@/lib/presentation-request";
import { enforceRateLimit } from "@/lib/rate-limit/limiter";

export async function testMailProviderConnectionAction() {
  const session = await auth();
  if (!session) redirect("/giris");
  if (session.role !== "SUPER_ADMIN") redirect("/admin/sistem-sagligi?error=forbidden");
  if (await isPresentationRequest()) redirect("/admin/sistem-sagligi?success=mail_mock");

  const rate = await enforceRateLimit({
    policyId: "mail_test",
    route: "/admin/sistem-sagligi",
    method: "POST",
    actorId: session.sub,
    actorRole: session.role
  });
  if (!rate.allowed) redirect("/admin/sistem-sagligi?error=rate-limit");

  const status = getMailProviderStatus();
  const result = await createMailProvider().testConnection();

  await writeAuditLog({
    actorId: session.sub,
    action: "mailProvider.test",
    entityType: "MailProvider",
    metadata: {
      requestedProvider: status.requestedProvider,
      effectiveProvider: status.effectiveProvider,
      smtpConfigured: status.smtpConfigured,
      ok: result.ok,
      code: result.code,
      latencyMs: result.latencyMs ?? 0
    }
  });

  revalidatePath("/admin/sistem-sagligi");
  if (result.provider === "MOCK") redirect("/admin/sistem-sagligi?success=mail_mock");
  redirect(`/admin/sistem-sagligi?${result.ok ? "success=mail_ok" : "error=mail_failed"}`);
}
