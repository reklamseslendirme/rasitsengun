import Link from "next/link";
import { UrgencyLevel } from "@prisma/client";
import {
  convertAIConversationToAppointmentAction,
  convertAIConversationToLeadAction,
  updateAIConversationAdminAction
} from "@/app/actions/admin-crm-actions";
import { requireAdminPermission } from "@/lib/auth/admin-guard";
import { canManageUnassignedIntake } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDate, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function AIConversationsAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  await requireAdminPermission(canManageUnassignedIntake, "/admin/ai-gorusmeleri");

  const category = queryValue(query, "category");
  const urgency = queryValue(query, "urgency");
  const risk = queryValue(query, "risk");
  const conversations = await db.aIConversation.findMany({
    where: {
      ...(category ? { category: { contains: category } } : {}),
      ...(urgency ? { urgencyLevel: urgency as UrgencyLevel } : {}),
      ...(risk ? { hasDeadlineRisk: risk === "true" } : {})
    },
    include: { messages: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const detailId = queryValue(query, "detail");
  const detail = conversations.find((conversation) => conversation.id === detailId) ?? conversations[0];
  const ragDetails = detail ? getRagDetails(detail.qualification) : null;

  return (
    <div className="space-y-6">
      <PageHeader title="AI Görüşmeleri" description="AI asistan görüşmelerini inceleyin, skorlayın ve CRM akışına dönüştürün." />
      <Feedback query={query} />
      <FormCard title="Filtreler">
        <form className="grid gap-4 md:grid-cols-4 md:items-end">
          <Field label="Kategori"><Input name="category" defaultValue={category} /></Field>
          <Field label="Aciliyet">
            <Select name="urgency" defaultValue={urgency}>
              <option value="">Tümü</option>
              {Object.values(UrgencyLevel).map((value) => <option key={value} value={value}>{urgencyLabel(value)}</option>)}
            </Select>
          </Field>
          <Field label="Deadline riski">
            <Select name="risk" defaultValue={risk}>
              <option value="">Tümü</option>
              <option value="true">Risk var</option>
              <option value="false">Risk yok</option>
            </Select>
          </Field>
          <Button type="submit">Filtrele</Button>
        </form>
      </FormCard>
      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <FormCard title="Görüşmeler" description={`${conversations.length} görüşme listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Kategori</Th>
                <Th>Skor</Th>
                <Th>Aciliyet</Th>
                <Th>Risk</Th>
                <Th>Durum</Th>
                <Th>Detay</Th>
              </tr>
            </thead>
            <tbody>
              {conversations.length ? conversations.map((conversation) => (
                <tr key={conversation.id}>
                  <Td>{conversation.category}</Td>
                  <Td>{leadScoreLabel(conversation.leadScore ?? "low")} · {conversation.qualificationScore}/100</Td>
                  <Td>{urgencyLabel(conversation.urgencyLevel)}</Td>
                  <Td>{conversation.hasDeadlineRisk ? "Var" : "Yok"}</Td>
                  <Td><StatusPill tone={conversation.status === "open" ? "warning" : "muted"}>{statusLabel(conversation.status)}</StatusPill></Td>
                  <Td><Link href={`/admin/ai-gorusmeleri?detail=${conversation.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Aç</Link></Td>
                </tr>
              )) : <EmptyRow colSpan={6} />}
            </tbody>
          </ResponsiveTable>
        </FormCard>
        <FormCard title="Görüşme detayı" description={detail ? `${formatDate(detail.createdAt)} tarihli görüşme` : "Detay için görüşme seçin."}>
          {detail ? (
            <div className="space-y-5">
              <form action={updateAIConversationAdminAction} className="grid gap-4">
                <input type="hidden" name="id" value={detail.id} />
                <div className="grid gap-4 md:grid-cols-3">
                  <Field label="Durum">
                    <Select name="status" defaultValue={detail.status}>
                      <option value="open">Açık</option>
                      <option value="closed">Kapalı</option>
                      <option value="archived">Arşiv</option>
                    </Select>
                  </Field>
                  <Field label="Aciliyet">
                    <Select name="urgencyLevel" defaultValue={detail.urgencyLevel}>
                      {Object.values(UrgencyLevel).map((value) => <option key={value} value={value}>{urgencyLabel(value)}</option>)}
                    </Select>
                  </Field>
                  <CheckboxField name="hasDeadlineRisk" label="Deadline riski" defaultChecked={detail.hasDeadlineRisk} />
                </div>
                <Field label="İç not">
                  <Textarea name="internalNote" defaultValue={detail.internalNote ?? ""} />
                </Field>
                <SubmitButton>Görüşmeyi güncelle</SubmitButton>
              </form>
              <div className="rounded-md border bg-secondary p-4 text-sm">
                <p className="font-medium">AI lead qualification</p>
                <div className="mt-3 grid gap-2 text-muted-foreground md:grid-cols-2">
                  <p><strong>Lead:</strong> {leadScoreLabel(detail.leadScore ?? "low")} · {detail.qualificationScore}/100</p>
                  <p><strong>Dava türü:</strong> {detail.caseType ?? "-"}</p>
                  <p><strong>Belge durumu:</strong> {detail.documentStatus ?? "-"}</p>
                  <p><strong>Kaynak:</strong> {detail.sourcePath ?? "-"}</p>
                </div>
              </div>
              {ragDetails ? <RagDetailsPanel details={ragDetails} /> : null}
              <div className="space-y-3">
                <p className="font-medium">Mesajlar</p>
                {detail.messages.map((message) => (
                  <div key={message.id} className="rounded-md border p-3 text-sm">
                    <p className="font-medium">{message.role === "user" ? "Kullanıcı" : "Asistan"}</p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">{message.content}</p>
                  </div>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <form action={convertAIConversationToLeadAction} className="rounded-md border p-4">
                  <input type="hidden" name="id" value={detail.id} />
                  <p className="font-medium">Lead’e dönüştür</p>
                  <Button type="submit" className="mt-3 w-full">Lead oluştur</Button>
                </form>
                <form action={convertAIConversationToAppointmentAction} className="grid gap-3 rounded-md border p-4">
                  <input type="hidden" name="id" value={detail.id} />
                  <p className="font-medium">Randevuya dönüştür</p>
                  <Input name="preferredDate" type="date" required />
                  <Input name="preferredTime" type="time" required />
                  <Button type="submit">Randevu oluştur</Button>
                </form>
              </div>
            </div>
          ) : <p className="text-sm text-muted-foreground">Görüşme yok.</p>}
        </FormCard>
      </div>
    </div>
  );
}

function urgencyLabel(value: string) {
  const labels: Record<string, string> = { LOW: "Düşük", MEDIUM: "Orta", HIGH: "Yüksek", CRITICAL: "Kritik" };
  return labels[value] ?? value;
}

type RagSource = {
  title: string;
  heading: string | null;
  sourceName: string | null;
  authority: string | null;
  score: number;
  excerpt: string;
};

type RagDetails = {
  status: string;
  sourceCount: number;
  retrievalMode: string;
  provider: string;
  generationMode: string;
  model: string | null;
  providerConfigured: boolean;
  providerUsed: string;
  fallbackReason: string | null;
  providerErrorCategory: string | null;
  durationMs: number;
  needsHumanReview: boolean;
  riskLevel: string;
  shadow: {
    attempted: boolean;
    available: boolean;
    topSourceChanged: boolean;
    lexicalTopSourceId: string | null;
    shadowHybridTopSourceId: string | null;
    semanticCandidateCount: number;
    durationMs: number;
    fallbackCategory: string | null;
  } | null;
  sources: RagSource[];
  ctas: Array<{ label: string; href: string; reason: string }>;
};

function RagDetailsPanel({ details }: { details: RagDetails }) {
  return (
    <div className="rounded-md border bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">Bilgi Merkezi / RAG</p>
        <StatusPill tone={details.status === "FOUND" ? "default" : "warning"}>
          {details.status === "FOUND" ? "Kaynaklı" : "Kaynak yok"}
        </StatusPill>
        <StatusPill tone="muted">{details.retrievalMode}</StatusPill>
        <StatusPill tone="muted">{providerLabel(details.provider)}</StatusPill>
        <StatusPill tone="muted">{generationModeLabel(details.generationMode)}</StatusPill>
      </div>
      <div className="mt-3 grid gap-2 text-muted-foreground md:grid-cols-2">
        <p><strong>Kaynak sayısı:</strong> {details.sourceCount}</p>
        <p><strong>Model:</strong> {details.model ?? "-"}</p>
        <p><strong>Provider hazır:</strong> {details.providerConfigured ? "Evet" : "Hayır"}</p>
        <p><strong>Provider kullanımı:</strong> {details.providerUsed}</p>
        <p><strong>İnsan incelemesi:</strong> {details.needsHumanReview ? "Gerekli" : "Standart"}</p>
        <p><strong>Risk:</strong> {details.riskLevel}</p>
        <p><strong>Süre:</strong> {details.durationMs} ms</p>
        <p><strong>Hata kategorisi:</strong> {details.providerErrorCategory ?? "-"}</p>
        <p><strong>Fallback:</strong> {fallbackLabel(details.fallbackReason)}</p>
      </div>
      {details.shadow?.attempted ? (
        <div className="mt-3 rounded-md border bg-secondary/50 p-3 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Semantic shadow</p>
          <p>Durum: {details.shadow.available ? "Uygun" : "Fallback"} · Aday: {details.shadow.semanticCandidateCount} · Süre: {details.shadow.durationMs} ms</p>
          <p>Top kaynak: {details.shadow.lexicalTopSourceId ?? "-"} -&gt; {details.shadow.shadowHybridTopSourceId ?? "-"} {details.shadow.topSourceChanged ? "(değişti)" : ""}</p>
          {details.shadow.fallbackCategory ? <p>Fallback: {details.shadow.fallbackCategory}</p> : null}
        </div>
      ) : null}
      {details.sources.length ? (
        <div className="mt-4 space-y-2">
          <p className="font-medium">Kullanılan kaynaklar</p>
          {details.sources.map((source, index) => (
            <div key={`${source.title}-${index}`} className="rounded-md border bg-secondary/50 p-3">
              <div className="font-medium">{source.title}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {[source.heading, source.sourceName, source.authority, `skor ${source.score}`].filter(Boolean).join(" · ")}
              </div>
              <p className="mt-2 line-clamp-2 text-muted-foreground">{source.excerpt}</p>
            </div>
          ))}
        </div>
      ) : null}
      {details.ctas.length ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {details.ctas.map((cta) => (
            <Link key={cta.href} href={cta.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {cta.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function getRagDetails(value: unknown): RagDetails | null {
  const qualification = asRecord(value);
  const rag = asRecord(qualification?.rag);
  if (!rag) return null;

  const providerStatus = asRecord(rag.providerStatus);
  return {
    status: stringValue(rag.status, "UNKNOWN"),
    sourceCount: numberValue(rag.sourceCount),
    retrievalMode: stringValue(rag.retrievalMode, "lexical"),
    provider: stringValue(providerStatus?.effectiveProvider, "unknown"),
    generationMode: stringValue(rag.generationMode ?? providerStatus?.generationMode, "unknown"),
    model: stringOrNull(rag.model ?? providerStatus?.model),
    providerConfigured: booleanValue(rag.providerConfigured ?? providerStatus?.providerConfigured),
    providerUsed: stringValue(rag.providerUsed ?? providerStatus?.providerUsed, "none"),
    fallbackReason: stringOrNull(providerStatus?.fallbackReason),
    providerErrorCategory: stringOrNull(rag.providerErrorCategory ?? providerStatus?.providerErrorCategory),
    durationMs: numberValue(rag.durationMs ?? providerStatus?.durationMs),
    needsHumanReview: booleanValue(rag.needsHumanReview ?? providerStatus?.needsHumanReview),
    riskLevel: stringValue(rag.riskLevel ?? providerStatus?.riskLevel, "-"),
    shadow: shadowFromJson(rag.shadow),
    sources: Array.isArray(rag.sources) ? rag.sources.map(sourceFromJson).filter((source): source is RagSource => Boolean(source)) : [],
    ctas: Array.isArray(rag.ctas) ? rag.ctas.map(ctaFromJson).filter((cta): cta is { label: string; href: string; reason: string } => Boolean(cta)) : []
  };
}

function shadowFromJson(value: unknown): RagDetails["shadow"] {
  const shadow = asRecord(value);
  if (!shadow) return null;
  return {
    attempted: booleanValue(shadow.attempted),
    available: booleanValue(shadow.available),
    topSourceChanged: booleanValue(shadow.topSourceChanged),
    lexicalTopSourceId: stringOrNull(shadow.lexicalTopSourceId),
    shadowHybridTopSourceId: stringOrNull(shadow.shadowHybridTopSourceId),
    semanticCandidateCount: numberValue(shadow.semanticCandidateCount),
    durationMs: numberValue(shadow.durationMs),
    fallbackCategory: stringOrNull(shadow.fallbackCategory)
  };
}

function sourceFromJson(value: unknown): RagSource | null {
  const source = asRecord(value);
  if (!source) return null;
  const title = stringValue(source.title, "");
  if (!title) return null;
  return {
    title,
    heading: stringOrNull(source.heading),
    sourceName: stringOrNull(source.sourceName),
    authority: stringOrNull(source.authority),
    score: numberValue(source.score),
    excerpt: stringValue(source.excerpt, "")
  };
}

function ctaFromJson(value: unknown) {
  const cta = asRecord(value);
  if (!cta) return null;
  const label = stringValue(cta.label, "");
  const href = stringValue(cta.href, "");
  if (!label || !href) return null;
  return { label, href, reason: stringValue(cta.reason, "") };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function stringValue(value: unknown, fallback: string) {
  return typeof value === "string" ? value : fallback;
}

function stringOrNull(value: unknown) {
  return typeof value === "string" && value.length ? value : null;
}

function numberValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function booleanValue(value: unknown) {
  return typeof value === "boolean" ? value : false;
}

function providerLabel(value: string) {
  if (value === "openai") return "OpenAI";
  if (value === "knowledge_center_grounded") return "Bilgi merkezi";
  if (value === "knowledge_center_deterministic") return "Bilgi merkezi";
  if (value === "safe_provider_fallback") return "Güvenli provider fallback";
  if (value === "safe_no_source_fallback") return "Güvenli fallback";
  return value;
}

function generationModeLabel(value: string) {
  const labels: Record<string, string> = {
    provider: "Provider",
    presentation: "Presentation",
    fallback: "Fallback"
  };
  return labels[value] ?? value;
}

function fallbackLabel(value: string | null) {
  const labels: Record<string, string> = {
    presentation_mode_deterministic_reply: "Sunum modu deterministik cevap",
    no_eligible_knowledge_sources: "Uygun kaynak bulunamadı",
    provider_not_openai: "Provider OpenAI değil",
    assistant_generation_disabled: "Asistan generation kapalı",
    rag_disabled: "RAG kapalı",
    missing_credential: "OpenAI credential yok",
    decrypt_failed: "Credential çözülemedi",
    provider_error: "Provider hatası",
    invalid_provider_response: "Provider cevabı geçersiz",
    openai_assistant_generation_prepared_but_not_enabled_in_this_phase: "OpenAI çağrısı bu fazda kapalı",
    openai_credential_missing: "OpenAI credential yok"
  };
  return value ? labels[value] ?? value : "-";
}

function statusLabel(value: string) {
  const labels: Record<string, string> = { open: "Açık", closed: "Kapalı", archived: "Arşiv" };
  return labels[value] ?? value;
}

function leadScoreLabel(value: string) {
  const labels: Record<string, string> = { hot: "Sıcak", medium: "Orta", low: "Düşük" };
  return labels[value] ?? value;
}
