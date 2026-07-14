"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertTriangle, Bot, CalendarCheck, MessageSquareText } from "lucide-react";
import { calculateToolAction, calculatorCtaRedirectAction, type CalculatorActionState } from "@/app/actions/calculator-actions";
import type { CalculatorField } from "@/lib/calculators/registry";
import type { PublicCalculatorTool } from "@/lib/content/public-content";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/forms/field";

const initialState: CalculatorActionState = { ok: false };

export function CalculatorForm({ calculator, fields }: { calculator: PublicCalculatorTool; fields: CalculatorField[] }) {
  if (!fields.length) return <InformationOnlyCalculator calculator={calculator} />;
  return <ActiveCalculatorForm calculator={calculator} fields={fields} />;
}

function ActiveCalculatorForm({ calculator, fields }: { calculator: PublicCalculatorTool; fields: CalculatorField[] }) {
  const [state, formAction, pending] = useActionState(calculateToolAction, initialState);
  const result = state.ok ? state.result : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_0.85fr]">
      <form action={formAction} className="space-y-5 rounded-lg border bg-white p-4 sm:p-5">
        <input type="hidden" name="calculatorSlug" value={calculator.slug} />
        <input type="hidden" name="sourcePath" value={`/hesaplama-araclari/${calculator.slug}`} />
        <div className="grid gap-4 md:grid-cols-2">
          {fields.map((field) => (
            <Field key={field.name} label={field.label} name={field.name} hint={field.placeholder}>
              {field.type === "select" ? (
                <Select id={field.name} name={field.name} required={field.required}>
                  <option value="">Seçiniz</option>
                  {(field.options ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              ) : (
                <Input
                  id={field.name}
                  name={field.name}
                  type={field.type}
                  required={field.required}
                  placeholder={field.placeholder}
                  step={field.type === "number" ? "0.01" : undefined}
                />
              )}
            </Field>
          ))}
        </div>
        <LegalDisclaimer>{calculator.disclaimer}</LegalDisclaimer>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? "Hesaplanıyor..." : "Hesapla ve sonucu göster"}</Button>
        {state.error ? <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">{state.error}</p> : null}
      </form>

      <aside className="space-y-4">
        {result ? (
          <>
            <div className="rounded-lg border bg-white p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-bronze-700">Sonuç</p>
              <h2 className="mt-2 text-xl font-semibold">{result.title}</h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">{result.summary}</p>
              <dl className="mt-5 grid gap-3">
                {result.items.map((item) => (
                  <div key={item.label} className={`rounded-md border p-3 ${item.tone === "danger" ? "border-red-200 bg-red-50" : item.tone === "warning" ? "border-amber-200 bg-amber-50" : "bg-secondary"}`}>
                    <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
                    <dd className="mt-1 font-semibold">{item.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <CtaPanel
              calculatorSlug={calculator.slug}
              resultId={state.resultId ?? ""}
              sourcePath={state.sourcePath ?? `/hesaplama-araclari/${calculator.slug}`}
              category={result.leadCategory}
            />
            <div className="rounded-lg border bg-white p-5">
              <h2 className="text-lg font-semibold">Uyarılar</h2>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                {result.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            </div>
          </>
        ) : (
          <div className="rounded-lg border bg-secondary p-5 text-sm leading-6 text-muted-foreground">
            <h2 className="text-lg font-semibold text-foreground">Sonuç burada görünecek</h2>
            <p className="mt-3">Bilgileri girip hesaplama yaptığınızda yaklaşık sonuç, ön görüşme ve randevu seçenekleri bu alanda listelenir.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function InformationOnlyCalculator({ calculator }: { calculator: PublicCalculatorTool }) {
  const sourcePath = `/hesaplama-araclari/${calculator.slug}`;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_0.85fr]">
      <section className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-amber-950">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div>
            <h2 className="text-lg font-semibold">Bilgilendirme aracı</h2>
            <p className="mt-2 text-sm leading-6">
              Bu başlık için hukukçu tarafından doğrulanmış bir hesaplama formülü henüz aktif değildir. Sayfa genel süreç bilgisi sunar; hesaplama sonucu üretmez veya kayıt oluşturmaz.
            </p>
          </div>
        </div>
        <LegalDisclaimer className="mt-5 bg-white">{calculator.disclaimer}</LegalDisclaimer>
      </section>
      <aside className="rounded-lg border bg-white p-5">
        <h2 className="text-lg font-semibold">Dosyanıza göre değerlendirme</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Tarih, belge ve olay ayrıntılarını ön görüşme veya randevu talebinde iletebilirsiniz.
        </p>
        <div className="mt-4 grid gap-2">
          <Link href={`/on-gorusme?category=${encodeURIComponent(calculator.category)}&sourcePath=${encodeURIComponent(sourcePath)}`} className={buttonVariants({ variant: "default", size: "lg", className: "w-full justify-start" })}>
            <MessageSquareText className="h-4 w-4" aria-hidden />
            Ön görüşme başlat
          </Link>
          <Link href={`/randevu?sourcePath=${encodeURIComponent(sourcePath)}&calculatorSlug=${encodeURIComponent(calculator.slug)}`} className={buttonVariants({ variant: "accent", size: "lg", className: "w-full justify-start" })}>
            <CalendarCheck className="h-4 w-4" aria-hidden />
            Randevu al
          </Link>
        </div>
      </aside>
    </div>
  );
}

function CtaPanel({ calculatorSlug, resultId, sourcePath, category }: { calculatorSlug: string; resultId: string; sourcePath: string; category: string }) {
  const buttons = [
    { target: "lead", label: "Ön görüşme başlat", icon: MessageSquareText },
    { target: "appointment", label: "Randevu Al", icon: CalendarCheck },
    { target: "ai", label: "AI ile devam et", icon: Bot }
  ];

  return (
    <div className="rounded-lg border bg-white p-5">
      <h2 className="text-lg font-semibold">Sonraki adım</h2>
      <div className="mt-4 grid gap-2">
        {buttons.map((item, index) => {
          const Icon = item.icon;
          return (
            <form key={`${item.target}-${index}`} action={calculatorCtaRedirectAction}>
              <input type="hidden" name="calculatorSlug" value={calculatorSlug} />
              <input type="hidden" name="resultId" value={resultId} />
              <input type="hidden" name="sourcePath" value={sourcePath} />
              <input type="hidden" name="category" value={category} />
              <input type="hidden" name="target" value={item.target} />
              <button className={buttonVariants({ variant: index === 0 ? "default" : index === 1 ? "accent" : "outline", size: "lg", className: "w-full justify-start gap-3 text-left" })}>
                <Icon className="h-4 w-4" aria-hidden />
                {item.label}
              </button>
            </form>
          );
        })}
      </div>
    </div>
  );
}
