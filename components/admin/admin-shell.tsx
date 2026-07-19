"use client";

import type React from "react";
import { useState } from "react";
import type { Role } from "@prisma/client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, LogOut, Menu, Scale } from "lucide-react";
import type { NavItem } from "@/config/navigation";
import { adminNavigationGroups } from "@/config/navigation";
import { siteConfig } from "@/config/site";
import { canAccessAdmin, canManageAiContent, canManageCases, canManageContent, canManageUnassignedIntake, canManageUsers } from "@/lib/auth/roles";

const presentationHiddenAdminHrefs = new Set(["/admin/ekip", "/admin/kvkk"]);

export function AdminShell({ children, role, presentationMode = false }: { children: React.ReactNode; role?: Role | null; presentationMode?: boolean }) {
  const pathname = usePathname();
  const navigationGroups = adminNavigationGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canSeeAdminItem(item.href, role) && (!presentationMode || !presentationHiddenAdminHrefs.has(item.href)))
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="min-h-screen bg-secondary">
      <aside className="fixed inset-y-0 left-0 hidden w-72 border-r bg-white lg:block">
        <Link href="/admin" prefetch={false} className="flex h-16 items-center gap-3 border-b px-4 font-semibold">
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Scale className="h-5 w-5" aria-hidden />
          </span>
          <span>{siteConfig.shortName}</span>
        </Link>
        <nav className="h-[calc(100vh-4rem)] overflow-y-auto px-3 py-3 text-sm" aria-label="Admin menü">
          <div className="grid gap-2">
            {navigationGroups.map((group) => (
              <AdminNavGroup key={group.title} title={group.title} items={group.items} pathname={pathname} />
            ))}
          </div>
        </nav>
      </aside>
      <div className="lg:pl-72">
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-3 border-b bg-white px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <details className="group relative lg:hidden">
              <summary className="flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-md border bg-white text-foreground focus-ring [&::-webkit-details-marker]:hidden">
                <Menu className="h-5 w-5" aria-hidden />
                <span className="sr-only">Admin menüsünü aç</span>
              </summary>
              <div className="absolute left-0 top-12 z-50 max-h-[calc(100vh-5rem)] w-[min(88vw,22rem)] overflow-y-auto rounded-md border bg-white p-3 shadow-lg">
                <nav className="text-sm" aria-label="Mobil admin menü">
                  <div className="grid gap-2">
                    {navigationGroups.map((group) => (
                      <AdminNavGroup key={group.title} title={group.title} items={group.items} pathname={pathname} />
                    ))}
                  </div>
                </nav>
              </div>
            </details>
            <p className="truncate font-semibold">Admin Panel</p>
            {presentationMode ? <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">Yerel sunum</span> : null}
          </div>
          <Link href="/cikis" prefetch={false} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <LogOut className="h-4 w-4" aria-hidden />
            Çıkış
          </Link>
        </header>
        <main className="min-w-0 p-4 sm:p-5">{children}</main>
      </div>
    </div>
  );
}

function AdminNavGroup({ title, items, pathname }: { title: string; items: NavItem[]; pathname: string }) {
  const hasActiveItem = items.some((item) => isActivePath(pathname, item.href));
  const [isOpen, setIsOpen] = useState(hasActiveItem || title === "Dashboard");

  return (
    <details className="group rounded-md" open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:bg-secondary [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="mt-1 grid gap-0.5">
        {items.map((item) => (
          <AdminNavLink key={item.href} item={item} isActive={isActivePath(pathname, item.href)} />
        ))}
      </div>
    </details>
  );
}

function AdminNavLink({ item, isActive }: { item: NavItem; isActive: boolean }) {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      prefetch={false}
      aria-current={isActive ? "page" : undefined}
      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground aria-[current=page]:bg-primary aria-[current=page]:font-medium aria-[current=page]:text-primary-foreground aria-[current=page]:shadow-sm"
    >
      {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden /> : null}
      <span className="truncate">{item.title}</span>
    </Link>
  );
}

function isActivePath(pathname: string, href: string) {
  if (href === "/admin") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function canSeeAdminItem(href: string, role?: Role | null) {
  if (!canAccessAdmin(role)) return false;
  if (href === "/admin") return true;
  if (["/admin/kullanicilar", "/admin/sistem-sagligi", "/admin/ai-ayarlari"].includes(href)) return canManageUsers(role);
  if (href === "/admin/ai-icerik") return canManageAiContent(role);
  if (href === "/admin/ai-gorusmeleri") return canManageUnassignedIntake(role);
  if (href === "/admin/hukuk-bilgi-merkezi" || href === "/admin/icerik-onay-merkezi") return Boolean(role && ["SUPER_ADMIN", "ADMIN", "EDITOR", "LAWYER"].includes(role));
  if (["/admin/programatik-seo", "/admin/hizmet-alanlari", "/admin/makaleler", "/admin/sss", "/admin/hukuk-sozlugu", "/admin/hesaplama-araclari", "/admin/ekip", "/admin/site-ayarlari", "/admin/seo", "/admin/kvkk", "/admin/bilgi-tabani", "/admin/loglar"].includes(href)) {
    return canManageContent(role);
  }
  return canManageCases(role);
}
