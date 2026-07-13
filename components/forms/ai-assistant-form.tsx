"use client";

import { useState, useTransition } from "react";
import { Bot, BookOpen, CalendarCheck, FileUp, Phone, Send } from "lucide-react";
import { submitAIAssistantAction } from "@/app/actions/ai-actions";
import { serviceAreas } from "@/config/service-areas";
import { siteConfig } from "@/config/site";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConsentCheckbox } from "@/components/forms/consent-checkbox";
import { Field } from "@/components/forms/field";
import { Badge } from "@/components/ui/badge";

type AssistantSource = {
  title: string;
  heading: string | null;
  sourceName: string | null;
  authority: string | null;
  sourceUrl: string | null;
  score: number;
  excerpt: string;
};

type AssistantCta = {
  label: string;
  href: string;
  reason: string;
};

export function AIAssistantForm({ defaultCategory, sourcePath }: { defaultCategory?: string; sourcePath?: string }) {
  const [message, setMessage] = useState("");
  const [response, setResponse] = useState<string | null>(null);
  const [urgency, setUrgency] = useState<string | null>(null);
  const [leadScore, setLeadScore] = useState<string | null>(null);
  const [caseType, setCaseType] = useState<string | null>(null);
  const [retrievalStatus, setRetrievalStatus] = useState<string | null>(null);
  const [sources, setSources] = useState<AssistantSource[]>([]);
  const [ctas, setCtas] = useState<AssistantCta[]>([]);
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
          if (result.ok) {
            setUrgency(result.urgencyLevel ?? null);
            setLeadScore(result.leadScore ?? null);
            setCaseType(result.caseType ?? null);
            setRetrievalStatus(result.retrievalStatus ?? null);
            setSources(result.sources ?? []);
            setCtas(result.ctas ?? []);
          } else {
            setUrgency(null);
            setLeadScore(null);
            setCaseType(null);
            setRetrievalStatus(null);
            setSources([]);
            setCtas([]);
          }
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
        <Select id="category" name="category" required defaultValue={defaultCategory ?? "Aile Hukuku"} className="min-h-11">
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
          className="min-h-36"
        />
      </Field>
      <ConsentCheckbox name="consentAccepted">
        AI asistanın hukuki tavsiye vermediğini, verilerin ön değerlendirme amacıyla işleneceğini ve avukat incelemesi gerektiğini kabul ediyorum.
      </ConsentCheckbox>
      <Button type="submit" disabled={pending} className="min-h-11 w-full sm:w-auto">
        <Send className="h-4 w-4" aria-hidden />
        {pending ? "Hazırlanıyor..." : "Ön değerlendirme oluştur"}
      </Button>
      {pending ? (
        <div className="rounded-lg border bg-secondary/50 p-4 text-sm text-muted-foreground" role="status" aria-live="polite">
          Bilgi merkezi kaynakları kontrol ediliyor ve güvenli ön yanıt hazırlanıyor.
        </div>
      ) : null}
      {response ? (
        <div className="space-y-4 rounded-lg border bg-sage-100 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">Kaynaklı ön değerlendirme</Badge>
            {retrievalStatus ? <Badge variant="outline">{retrievalStatus === "FOUND" ? "Kaynak bulundu" : "Kaynak bulunamadı"}</Badge> : null}
            {urgency ? <Badge variant="outline">Aciliyet: {urgency}</Badge> : null}
            {leadScore ? <Badge variant="outline">Lead: {leadScoreLabel(leadScore)}</Badge> : null}
            {caseType ? <Badge variant="outline">{caseType}</Badge> : null}
          </div>
          <p className="whitespace-pre-line text-sm leading-6">{response}</p>
          {ctas.length ? (
            <div className="grid gap-2 sm:grid-cols-3">
              {ctas.map((cta) => (
                <a
                  key={cta.href}
                  href={cta.href}
                  className="flex min-h-12 items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm font-medium transition hover:border-primary hover:text-primary"
                >
                  <CtaIcon href={cta.href} />
                  <span>{cta.label}</span>
                </a>
              ))}
            </div>
          ) : null}
          {sources.length ? (
            <details className="rounded-md border bg-white p-3">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                <BookOpen className="h-4 w-4 text-primary" aria-hidden />
                Kullanılan kaynaklar ({sources.length})
              </summary>
              <div className="mt-3 space-y-3">
                {sources.map((source, index) => (
                  <article key={`${source.title}-${index}`} className="rounded-md bg-secondary/60 p-3 text-sm">
                    <div className="font-medium">{source.title}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {[source.heading, source.sourceName, source.authority].filter(Boolean).join(" · ")}
                    </div>
                    <p className="mt-2 line-clamp-3 text-muted-foreground">{source.excerpt}</p>
                    {source.sourceUrl ? (
                      <a href={source.sourceUrl} className="mt-2 inline-block text-xs font-medium text-primary" target="_blank" rel="noreferrer">
                        Kaynağı aç
                      </a>
                    ) : null}
                  </article>
                ))}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

function CtaIcon({ href }: { href: string }) {
  if (href.includes("randevu")) return <CalendarCheck className="h-4 w-4" aria-hidden />;
  if (href.includes("belge")) return <FileUp className="h-4 w-4" aria-hidden />;
  if (href.includes("iletisim")) return <Phone className="h-4 w-4" aria-hidden />;
  return <Bot className="h-4 w-4" aria-hidden />;
}

function leadScoreLabel(value: string) {
  const labels: Record<string, string> = {
    hot: "Sıcak",
    medium: "Orta",
    low: "Düşük"
  };
  return labels[value] ?? value;
}
