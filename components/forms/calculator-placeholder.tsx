"use client";

import { useState } from "react";
import type { CalculatorSeed } from "@/config/content";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/field";

export function CalculatorPlaceholder({ calculator }: { calculator: CalculatorSeed }) {
  const [result, setResult] = useState<string | null>(null);

  return (
    <form
      className="space-y-5 rounded-lg border bg-white p-5"
      onSubmit={(event) => {
        event.preventDefault();
        setResult(
          "Girilen bilgilerle yaklaşık bir ön bilgilendirme notu oluşturuldu. Net hesaplama için belge, tarih ve dosya türü avukat tarafından incelenmelidir."
        );
      }}
    >
      {calculator.fields.map((field) => (
        <Field key={field.name} label={field.label} name={field.name}>
          <Input id={field.name} name={field.name} type={field.type} required />
        </Field>
      ))}
      <LegalDisclaimer>
        Bu hesaplama yaklaşık ve bilgilendirme amaçlıdır. Hukuki değerlendirme için avukatla görüşünüz.
      </LegalDisclaimer>
      <Button type="submit">Ön hesaplama oluştur</Button>
      {result ? <p className="rounded-lg border bg-sage-100 p-4 text-sm leading-6">{result}</p> : null}
    </form>
  );
}
