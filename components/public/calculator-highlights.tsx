import Link from "next/link";
import { Gauge } from "lucide-react";
import { getPublicCalculatorTools } from "@/lib/content/public-content";

export async function CalculatorHighlights({ limit = 4 }: { limit?: number }) {
  const calculators = await getPublicCalculatorTools(limit);

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {calculators.map((calculator) => (
        <Link
          key={calculator.slug}
          href={`/hesaplama-araclari/${calculator.slug}`}
          className="rounded-lg border bg-white p-4 transition hover:border-bronze-500/60"
        >
          <Gauge className="mb-3 h-5 w-5 text-bronze-700" aria-hidden />
          <p className="font-medium">{calculator.title}</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{calculator.description}</p>
        </Link>
      ))}
    </div>
  );
}
