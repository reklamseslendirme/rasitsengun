import type React from "react";
import { StructuredData } from "@/components/seo/structured-data";
import { breadcrumbJsonLd } from "@/lib/seo/json-ld";

export function PageShell({
  eyebrow,
  title,
  description,
  children,
  breadcrumbs
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  breadcrumbs?: Array<{ name: string; path: string }>;
}) {
  return (
    <>
      {breadcrumbs ? <StructuredData data={breadcrumbJsonLd(breadcrumbs)} /> : null}
      <section className="border-b bg-white py-8 md:py-12">
        <div className="container-page max-w-4xl space-y-3">
          {eyebrow ? (
            <p className="text-sm font-medium uppercase tracking-[0.16em] text-bronze-700">{eyebrow}</p>
          ) : null}
          <h1 className="text-3xl font-semibold leading-tight tracking-normal md:text-5xl">{title}</h1>
          {description ? <p className="text-base leading-7 text-muted-foreground md:text-lg md:leading-8">{description}</p> : null}
        </div>
      </section>
      <section className="container-page py-8 md:py-12">{children}</section>
    </>
  );
}
