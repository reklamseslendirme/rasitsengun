import { ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

const defaultDisclaimer = "Bu web sitesi bilgilendirme amaçlıdır. Hukuki değerlendirme için avukat incelemesi gerekir.";

export function LegalDisclaimer({
  children,
  className
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-lg border bg-sage-100 p-4 text-sm leading-6", className)}>
      <div className="flex gap-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 flex-none text-sage-600" aria-hidden />
        <p>{children ?? defaultDisclaimer}</p>
      </div>
    </div>
  );
}
