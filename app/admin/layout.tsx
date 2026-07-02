import type React from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { auth } from "@/lib/auth/session";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  return <AdminShell role={session?.role}>{children}</AdminShell>;
}
