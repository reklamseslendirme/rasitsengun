"use client";

import { useState, useTransition } from "react";
import { Bot, Send } from "lucide-react";
import { submitAIAssistantAction } from "@/app/actions/ai-actions";
import { serviceAreas } from "@/config/service-areas";
import { siteConfig } from "@/config/site";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { Field } from "@/components/forms/field";
import { Badge } from "@/components/ui/badge";

export function AIAssistantForm({ defaultCategory, sourcePath }: { defaultCategory?: string; sourcePath?: string }) {
  const [message, setMessage] = useState("");
  const [response, setResponse] = useState<string | null>(null);
  const [urgency, setUrgency] = useState<string | null>(null);
  const [leadScore, setLeadScore] = useState<string | null>(null);
  const [caseType, setCaseType] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="space-y-5 rounded-lg border bg-white p-4 sm:space-y-6 sm:p-5"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => {
          const result = await submitAIAssistantAction({
            category: String(formData.get("category") ?? ""),
            message: String(formData.get("message") ?? ""),
            sourcePath,
            consentAccepted: formData.get("consentAccepted") === "on"
          });
          setResponse(result.message);
          setUrgency(result.ok ? result.urgencyLevel ?? null : null);
          setLeadScore(result.ok ? result.leadScore ?? null : null);
          setCaseType(result.ok ? result.caseType ?? null : null);
        });
      }}
    >
      <div className="flex items-center gap-3">
        <span className="rounded-md bg-secondary p-3">
          <Bot className="h-5 w-5 text-primary" aria-hidden />
        </span>
        <div>
          <h2 className="text-xl font-semibold">Ön görüşme asistanı</h2>
          <p className="text-sm text-muted-foreground">{siteConfig.aiDisclaimer}</p>
        </div>
      </div>
      <Field label="Kategori" name="category">
        <Select id="category" name="category" required defaultValue={defaultCategory ?? "Aile Hukuku"}>
          {serviceAreas.slice(0, 20).map((service) => (
            <option key={service.slug} value={service.title}>
              {service.title}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label="Kısa olay özeti"
        name="message"
        hint="Tebligat, dava veya icra tarihi varsa belirtin; gereksiz kişisel veri paylaşmayın."
      >
        <Textarea
          id="message"
          name="message"
          required
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </Field>
      <ConsentCheckbox name="consentAccepted">
        AI asistanın hukuki tavsiye vermediğini, verilerin ön değerlendirme amacıyla işleneceğini ve avukat incelemesi gerektiğini kabul ediyorum.
      </ConsentCheckbox>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        <Send className="h-4 w-4" aria-hidden />
        {pending ? "Hazırlanıyor..." : "Ön değerlendirme oluştur"}
      </Button>
      {response ? (
        <div className="rounded-lg border bg-sage-100 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="secondary">Beta asistan</Badge>
            {urgency ? <Badge variant="outline">Aciliyet: {urgency}</Badge> : null}
            {leadScore ? <Badge variant="outline">Lead: {leadScoreLabel(leadScore)}</Badge> : null}
            {caseType ? <Badge variant="outline">{caseType}</Badge> : null}
          </div>
          <p className="whitespace-pre-line text-sm leading-6">{response}</p>
        </div>
      ) : null}
    </form>
  );
}

function leadScoreLabel(value: string) {
  const labels: Record<string, string> = {
    hot: "Sıcak",
    medium: "Orta",
    low: "Düşük"
  };
  return labels[value] ?? value;
}
