import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export function ClientHeader() {
  return (
    <header className="border-b bg-white">
      <div className="container-page flex min-h-16 flex-wrap items-center justify-between gap-3">
        <Link href="/panel" className="font-semibold">
          Müvekkil Paneli
        </Link>
        <nav className="flex flex-wrap gap-2 text-sm">
          <Link href="/panel/dosyalarim" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Dosyalarım
          </Link>
          <Link href="/panel/belgelerim" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Belgelerim
          </Link>
          <Link href="/panel/randevularim" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Randevularım
          </Link>
          <Link href="/panel/profilim" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Profilim
          </Link>
          <Link href="/cikis" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Çıkış
          </Link>
        </nav>
      </div>
    </header>
  );
}
