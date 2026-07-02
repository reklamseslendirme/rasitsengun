"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck, FileText, Menu, Phone, X } from "lucide-react";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type PublicNavItem = {
  title: string;
  href: string;
};

const phoneHref = "tel:+905326692091";

export function PublicDesktopNav({ items }: { items: PublicNavItem[] }) {
  const pathname = usePathname();

  return (
    <nav className="hidden items-center gap-5 text-sm lg:flex" aria-label="Ana menü">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={cn(
            "rounded-md px-1 py-2 text-muted-foreground transition-colors hover:text-foreground",
            isActivePath(pathname, item.href) && "font-semibold text-foreground"
          )}
          aria-current={isActivePath(pathname, item.href) ? "page" : undefined}
        >
          {item.title}
        </Link>
      ))}
    </nav>
  );
}

export function PublicMobileNav({ items }: { items: PublicNavItem[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  return (
    <div className="lg:hidden">
      <button
        type="button"
        className="inline-flex h-11 items-center justify-center gap-2 rounded-md border bg-white px-3 text-sm font-medium text-foreground shadow-sm focus-ring"
        aria-expanded={open}
        aria-controls="mobile-public-nav"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
        Menü
      </button>

      {open ? (
        <div id="mobile-public-nav" className="absolute inset-x-0 top-full border-b bg-white shadow-lg">
          <nav className="container-page grid gap-2 py-4" aria-label="Mobil ana menü">
            {items.map((item) => {
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex min-h-12 items-center rounded-md px-3 text-base font-medium text-muted-foreground transition-colors",
                    active ? "bg-primary text-primary-foreground" : "hover:bg-secondary hover:text-foreground"
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  {item.title}
                </Link>
              );
            })}
            <div className="mt-2 grid gap-2 border-t pt-3">
              <Link
                href={phoneHref}
                onClick={() => setOpen(false)}
                className={buttonVariants({ variant: "default", size: "lg", className: "w-full justify-start" })}
              >
                <Phone className="h-5 w-5" aria-hidden />
                Ara
              </Link>
              <Link
                href="/randevu"
                onClick={() => setOpen(false)}
                className={buttonVariants({ variant: "accent", size: "lg", className: "w-full justify-start" })}
              >
                <CalendarCheck className="h-5 w-5" aria-hidden />
                Randevu Al
              </Link>
              <Link
                href="/on-gorusme"
                onClick={() => setOpen(false)}
                className={buttonVariants({ variant: "outline", size: "lg", className: "w-full justify-start" })}
              >
                <FileText className="h-5 w-5" aria-hidden />
                Ön Görüşme
              </Link>
            </div>
          </nav>
        </div>
      ) : null}
    </div>
  );
}

function isActivePath(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
