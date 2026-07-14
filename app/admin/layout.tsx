import type React from "react";
import { headers } from "next/headers";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import { isPresentationModeEnabledForHost, presentationHeaderName } from "@/lib/presentation-mode";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const [session, headerStore] = await Promise.all([requireAdminSession(), headers()]);
  const presentationMode = headerStore.get(presentationHeaderName) === "admin" &&
    isPresentationModeEnabledForHost(headerStore.get("host"));
  return <AdminShell role={session.role} presentationMode={presentationMode}>{children}</AdminShell>;
}
