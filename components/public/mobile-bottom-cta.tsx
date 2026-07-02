import Link from "next/link";
import { CalendarCheck, FileText, Phone } from "lucide-react";

const items = [
  { label: "Ara", href: "tel:+905326692091", icon: Phone },
  { label: "Randevu Al", href: "/randevu", icon: CalendarCheck },
  { label: "Ön Görüşme", href: "/on-gorusme", icon: FileText }
];

export function MobileBottomCta() {
  return (
    <>
      <div className="h-20 md:hidden" aria-hidden />
      <nav className="fixed inset-x-0 bottom-0 z-50 border-t bg-white/95 px-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2 shadow-[0_-12px_30px_rgba(15,23,42,0.12)] backdrop-blur md:hidden" aria-label="Mobil hızlı işlemler">
        <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-md border bg-secondary px-2 text-center text-xs font-semibold text-foreground transition-colors active:bg-muted"
              >
                <Icon className="h-5 w-5 text-primary" aria-hidden />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
