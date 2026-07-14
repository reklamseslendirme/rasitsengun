import Link from "next/link";
import { headers } from "next/headers";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isPresentationModeEnabledForHost, presentationHeaderName } from "@/lib/presentation-mode";

export async function ClientHeader() {
  const headerStore = await headers();
  const presentationMode = headerStore.get(presentationHeaderName) === "panel" &&
    isPresentationModeEnabledForHost(headerStore.get("host"));

  return (
    <header className="border-b bg-white">
      <div className="container-page flex min-h-16 flex-wrap items-center justify-between gap-3 py-3 sm:py-0">
        <div className="flex items-center gap-2">
          <Link href="/panel" className="font-semibold">
            Müvekkil Paneli
          </Link>
          {presentationMode ? <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">Demo</span> : null}
        </div>
        <nav className="flex w-full gap-2 overflow-x-auto pb-1 text-sm sm:w-auto sm:pb-0" aria-label="Müvekkil paneli menüsü">
          <Link href="/panel/dosyalarim" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0")}>
            Dosyalarım
          </Link>
          <Link href="/panel/belgelerim" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0")}>
            Belgelerim
          </Link>
          <Link href="/panel/randevularim" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0")}>
            Randevularım
          </Link>
          <Link href="/panel/profilim" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0")}>
            Profilim
          </Link>
          <Link href="/cikis" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}>
            Çıkış
          </Link>
        </nav>
      </div>
    </header>
  );
}
