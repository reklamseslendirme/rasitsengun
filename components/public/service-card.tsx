import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ServiceAreaSeed } from "@/config/service-areas";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function ServiceCard({ service }: { service: ServiceAreaSeed }) {
  return (
    <Card className="h-full transition hover:-translate-y-0.5 hover:border-bronze-500/60">
      <CardHeader>
        <CardTitle className="flex items-start justify-between gap-4">
          <span>{service.title}</span>
          <ArrowUpRight className="h-5 w-5 flex-none text-bronze-500" aria-hidden />
        </CardTitle>
        <CardDescription>{service.shortDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <Link href={`/hizmet-alanlari/${service.slug}`} className="text-sm font-medium text-primary underline">
          Detaylı bilgilendirme
        </Link>
      </CardContent>
    </Card>
  );
}
