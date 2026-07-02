import Link from "next/link";
import { CalendarCheck, LogIn, Scale } from "lucide-react";
import { publicNavigation } from "@/config/navigation";
import { PublicDesktopNav, PublicMobileNav } from "@/components/public/public-nav";
import { buttonVariants } from "@/components/ui/button";
import { getPublicSiteSettings } from "@/lib/content/public-content";

export async function PublicHeader() {
  const settings = await getPublicSiteSettings();

  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <div className="container-page relative flex min-h-16 items-center justify-between gap-3">
        <Link href="/" className="flex min-w-0 items-center gap-2 font-semibold sm:gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Scale className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-0 leading-tight">
            {settings.lawyerName}
            <span className="hidden text-xs font-normal text-muted-foreground sm:block">Hukuk Platformu</span>
          </span>
        </Link>

        <PublicDesktopNav items={publicNavigation} />

        <div className="hidden items-center gap-2 lg:flex">
          <Link href="/giris" className={buttonVariants({ variant: "ghost", size: "icon" })} title="Giriş">
            <LogIn className="h-4 w-4" aria-hidden />
            <span className="sr-only">Giriş</span>
          </Link>
          <Link href="/randevu" className={buttonVariants({ variant: "accent", size: "sm" })}>
            <CalendarCheck className="h-4 w-4" aria-hidden />
            Randevu
          </Link>
        </div>

        <PublicMobileNav items={publicNavigation} />
      </div>
    </header>
  );
}
