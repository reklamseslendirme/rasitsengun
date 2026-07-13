import Link from "next/link";
import { redirect } from "next/navigation";
import { ContentDraftStatus, ContentDraftTargetType, IndexMode, type Prisma, type Role } from "@prisma/client";
import {
  generateAiContentDraftAction,
  transitionAiContentDraftAction,
  updateAiContentDraftAction
} from "@/app/actions/ai-content-actions";
import { auth } from "@/lib/auth/session";
import { canAccessAdmin } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDateTime, queryValue } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type DraftRow = Prisma.ContentDraftGetPayload<{
  include: {
    city: true;
    serviceArea: true;
    createdBy: true;
    reviewedBy: true;
    approvedBy: true;
  };
}>;
type CityOption = { id: string; name: string; slug: string };
type ServiceOption = { id: string; title: string; slug: string };
type WorkflowMetadata = {
  slug?: string;
  seoTitle?: string;
  canonical?: string;
  indexMode?: IndexMode;
  processSteps?: string[];
  requiredDocuments?: string[];
  localIntro?: string;
  localExamples?: string[];
};

export default async function AiContentAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canAccessAdmin(session.role)) redirect("/giris");

  const [drafts, cities, services] = await Promise.all([
    db.contentDraft.findMany({
      include: { city: true, serviceArea: true, createdBy: true, reviewedBy: true, approvedBy: true },
      orderBy: [{ updatedAt: "desc" }],
      take: 120
    }),
    db.city.findMany({ where: { isActive: true }, orderBy: [{ plateCode: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true } }),
    db.serviceArea.findMany({ where: { isPublished: true }, orderBy: [{ order: "asc" }, { title: "asc" }], select: { id: true, title: true, slug: true } })
  ]);
  const selectedDraft = drafts.find((draft) => draft.id === queryValue(query, "draft")) ?? drafts[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI İçerik Taslakları"
        description="AI içerik üretir, fakat yayın için editör incelemesi, avukat onayı ve admin yayını zorunludur."
      />
      <Feedback query={query} />
      {queryValue(query, "quality") ? (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Yayın kalite kapısı: {queryValue(query, "quality")}
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[0.78fr_1.22fr]">
        <CreateDraftCard cities={cities} services={services} role={session.role} />
        <DraftList drafts={drafts} selectedId={selectedDraft?.id} />
      </div>

      {selectedDraft ? <DraftDetail draft={selectedDraft} role={session.role} /> : null}
    </div>
  );
}

function CreateDraftCard({ cities, services, role }: { cities: CityOption[]; services: ServiceOption[]; role: Role }) {
  if (!canCreateDraft(role)) {
    return (
      <FormCard title="Yeni taslak oluştur" description="Bu rol yeni AI taslak oluşturamaz; editör incelemesi veya onay adımlarında görev alır.">
        <p className="text-sm text-muted-foreground">ASSISTANT taslak oluşturabilir, EDITOR düzenleyip avukat incelemesine gönderebilir.</p>
      </FormCard>
    );
  }

  return (
    <FormCard title="Yeni taslak oluştur" description="OPENAI_API_KEY yoksa güvenli mock provider çalışır. Taslak doğrudan yayınlanmaz.">
      <form action={generateAiContentDraftAction} className="grid gap-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Hedef türü">
            <Select name="targetType" defaultValue={ContentDraftTargetType.CITY_SERVICE_LANDING}>
              {Object.values(ContentDraftTargetType).map((type) => <option key={type} value={type}>{targetTypeLabel(type)}</option>)}
            </Select>
          </Field>
          <Field label="Hizmet">
            <Select name="serviceAreaId" defaultValue={services[0]?.id}>
              <option value="">Seçilmedi</option>
              {services.map((service) => <option key={service.id} value={service.id}>{service.title}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Şehir">
          <Select name="cityId" defaultValue={cities.find((city) => city.slug === "rize")?.id ?? cities[0]?.id}>
            <option value="">Seçilmedi</option>
            {cities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}
          </Select>
        </Field>
        <Field label="Özel prompt">
          <Textarea name="prompt" placeholder="Örn. tapu kaydı, deliller, süre riski ve ön görüşme CTA vurgulansın." />
        </Field>
        <SubmitButton>AI taslak üret</SubmitButton>
      </form>
    </FormCard>
  );
}

function DraftList({ drafts, selectedId }: { drafts: DraftRow[]; selectedId?: string }) {
  return (
    <FormCard title="Taslak listesi" description={`${drafts.length} kayıt listeleniyor.`}>
      <ResponsiveTable>
        <thead>
          <tr>
            <Th>Başlık</Th>
            <Th>Hedef</Th>
            <Th>Durum</Th>
            <Th>Oluşturan</Th>
            <Th>Onaylayan</Th>
            <Th>Tarih</Th>
            <Th>İşlem</Th>
          </tr>
        </thead>
        <tbody>
          {drafts.length ? drafts.map((draft) => (
            <tr key={draft.id} className={draft.id === selectedId ? "bg-secondary/60" : undefined}>
              <Td>
                <div className="font-medium">{draft.generatedTitle ?? "Başlıksız taslak"}</div>
                <div className="text-xs text-muted-foreground">{draft.generatedMetaDescription ?? draft.prompt.slice(0, 90)}</div>
              </Td>
              <Td>
                <div>{targetTypeLabel(draft.targetType)}</div>
                <div className="text-xs text-muted-foreground">{draft.city?.name ?? "-"} / {draft.serviceArea?.title ?? "-"}</div>
              </Td>
              <Td><DraftStatusPill status={draft.status} /></Td>
              <Td>{draft.createdBy?.name ?? draft.createdBy?.email ?? "-"}</Td>
              <Td>{draft.approvedBy?.name ?? draft.approvedBy?.email ?? "-"}</Td>
              <Td>{formatDateTime(draft.createdAt)}</Td>
              <Td><Link href={`/admin/ai-icerik?draft=${draft.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Aç</Link></Td>
            </tr>
          )) : <EmptyRow colSpan={7} />}
        </tbody>
      </ResponsiveTable>
    </FormCard>
  );
}

function DraftDetail({ draft, role }: { draft: DraftRow; role: Role }) {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const faq = asFaqArray(draft.generatedFaq);
  const internalLinks = asLinkArray(draft.generatedInternalLinks);
  const seoRiskNotes = asStringArray(draft.seoRiskNotes);
  const legalRiskNotes = asStringArray(draft.legalRiskNotes);
  const qualityIssues = publishGatePreview(draft, metadata);
  const canEdit = canEditDraft(role, draft.status);

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_0.72fr]">
      <FormCard title="Taslak detay ve düzenleme" description="Editör bu alanları düzeltip inceleme akışına gönderebilir.">
        <form action={updateAiContentDraftAction} className="grid gap-4">
          <input type="hidden" name="id" value={draft.id} />
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Başlık"><Input name="generatedTitle" defaultValue={draft.generatedTitle ?? ""} /></Field>
            <Field label="Slug"><Input name="slug" defaultValue={metadata.slug ?? ""} /></Field>
            <Field label="SEO title"><Input name="seoTitle" defaultValue={metadata.seoTitle ?? draft.generatedTitle ?? ""} /></Field>
            <Field label="Meta description"><Input name="generatedMetaDescription" defaultValue={draft.generatedMetaDescription ?? ""} /></Field>
          </div>
          <Field label="Kısa Cevap">
            <Textarea name="generatedSummary" defaultValue={draft.generatedSummary ?? ""} />
          </Field>
          <Field label="Ana içerik">
            <Textarea name="generatedContent" defaultValue={draft.generatedContent ?? ""} rows={12} />
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Süreç adımları">
              <Textarea name="processStepsText" defaultValue={(metadata.processSteps ?? []).join("\n")} placeholder="Her satıra bir süreç adımı" />
            </Field>
            <Field label="Gerekli belgeler">
              <Textarea name="requiredDocumentsText" defaultValue={(metadata.requiredDocuments ?? []).join("\n")} placeholder="Her satıra bir belge" />
            </Field>
          </div>
          <Field label="SSS">
            <Textarea name="generatedFaqText" defaultValue={faq.map((item) => `${item.question} | ${item.answer}`).join("\n")} placeholder="Soru | Cevap" />
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Yerel giriş">
              <Textarea name="localIntro" defaultValue={metadata.localIntro ?? ""} placeholder="Şehir/hizmet landing için yerel bağlam" />
            </Field>
            <Field label="Örnek senaryolar">
              <Textarea name="localExamplesText" defaultValue={(metadata.localExamples ?? []).join("\n")} placeholder="Her satıra ölçülü örnek senaryo" />
            </Field>
          </div>
          <Field label="İç link önerileri">
            <Textarea name="generatedInternalLinksText" defaultValue={internalLinks.map((item) => `${item.title} | ${item.href} | ${item.description ?? ""}`).join("\n")} placeholder="Başlık | /url | Açıklama" />
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Canonical"><Input name="canonical" defaultValue={metadata.canonical ?? ""} /></Field>
            <Field label="Index/noindex önerisi">
              <Select name="indexMode" defaultValue={metadata.indexMode ?? IndexMode.INDEX}>
                <option value={IndexMode.INDEX}>Index</option>
                <option value={IndexMode.NOINDEX}>Noindex</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="SEO risk notları"><Textarea name="seoRiskNotesText" defaultValue={seoRiskNotes.join("\n")} /></Field>
            <Field label="Hukuki risk notları"><Textarea name="legalRiskNotesText" defaultValue={legalRiskNotes.join("\n")} /></Field>
          </div>
          {canEdit ? <SubmitButton>Taslağı güncelle</SubmitButton> : <p className="text-sm text-muted-foreground">Bu rol veya mevcut durum taslak içeriğini düzenleyemez.</p>}
        </form>
      </FormCard>

      <div className="space-y-6">
        <FormCard title="Yayın akışı" description="AI taslak doğrudan yayınlanmaz. Sıralı onay gerekir.">
          <div className="mb-4 flex flex-wrap gap-2">
            {Object.values(ContentDraftStatus).map((status) => (
              <DraftStatusPill key={status} status={status} active={draft.status === status} />
            ))}
          </div>
          <div className="grid gap-2">
            <TransitionButton id={draft.id} action="send_editor" label="Editör incelemesine gönder" disabled={!canSendEditor(draft.status, role)} />
            <TransitionButton id={draft.id} action="send_lawyer" label="Avukat onayına gönder" disabled={!canSendLawyer(draft.status, role)} />
            <TransitionButton id={draft.id} action="approve" label="Onayla" disabled={!canApprove(draft.status, role)} />
            <TransitionButton id={draft.id} action="publish" label="Yayına aktar" disabled={!canPublish(draft.status, role)} />
            <div className="grid grid-cols-2 gap-2">
              <TransitionButton id={draft.id} action="reject" label="Reddet" disabled={!canReject(draft.status, role)} />
              <TransitionButton id={draft.id} action="archive" label="Arşivle" disabled={!canArchive(role)} />
            </div>
          </div>
        </FormCard>

        <FormCard title="Yayın kalite kapısı" description="Publish öncesi server action aynı kontrolleri zorunlu olarak uygular.">
          {qualityIssues.length ? (
            <ul className="grid gap-2 text-sm text-amber-900">
              {qualityIssues.map((issue) => <li key={issue} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2">{issue}</li>)}
            </ul>
          ) : (
            <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Zorunlu alanlar tamamlanmış görünüyor. Avukat onayı sonrası admin publish edebilir.</p>
          )}
        </FormCard>
        <PreviewCard title="Schema / Metadata Önizleme" value={draft.generatedSchemaPreview} />
        <PreviewCard title="Internal Links" value={draft.generatedInternalLinks} />
        <FormCard title="Yayın hedefi" description="Yayına aktar aksiyonu hedef türe göre mevcut tabloya veri aktarır; aynı slug veya kayıt tekrar duplicate üretmez.">
          <dl className="grid gap-3 text-sm">
            <div><dt className="font-medium">Hedef</dt><dd className="text-muted-foreground">{targetTypeLabel(draft.targetType)}</dd></div>
            <div><dt className="font-medium">Hedef kayıt</dt><dd className="text-muted-foreground">{draft.targetId ?? "-"}</dd></div>
            <div><dt className="font-medium">Slug</dt><dd className="text-muted-foreground">{metadata.slug ?? "-"}</dd></div>
            <div><dt className="font-medium">Index önerisi</dt><dd className="text-muted-foreground">{metadata.indexMode ?? "-"}</dd></div>
            <div><dt className="font-medium">Şehir</dt><dd className="text-muted-foreground">{draft.city?.name ?? "-"}</dd></div>
            <div><dt className="font-medium">Hizmet</dt><dd className="text-muted-foreground">{draft.serviceArea?.title ?? "-"}</dd></div>
            <div><dt className="font-medium">Yayın tarihi</dt><dd className="text-muted-foreground">{formatDateTime(draft.publishedAt)}</dd></div>
          </dl>
        </FormCard>
      </div>
    </div>
  );
}

function TransitionButton({ id, action, label, disabled }: { id: string; action: string; label: string; disabled: boolean }) {
  return (
    <form action={transitionAiContentDraftAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <button disabled={disabled} className={buttonVariants({ variant: action === "publish" ? "default" : "outline", className: "w-full disabled:pointer-events-none disabled:opacity-50" })}>
        {label}
      </button>
    </form>
  );
}

function PreviewCard({ title, value }: { title: string; value: unknown }) {
  return (
    <FormCard title={title}>
      <pre className="max-h-80 overflow-auto rounded-md bg-slate-950 p-4 text-xs leading-5 text-slate-50">
        {JSON.stringify(value ?? {}, null, 2)}
      </pre>
    </FormCard>
  );
}

function DraftStatusPill({ status, active = true }: { status: ContentDraftStatus; active?: boolean }) {
  const tone = status === "REJECTED" ? "danger" : status === "AI_DRAFT" || status === "ARCHIVED" ? "muted" : status === "PUBLISHED" || status === "APPROVED" ? "default" : "warning";
  return <StatusPill tone={active ? tone : "muted"}>{statusLabel(status)}</StatusPill>;
}

function targetTypeLabel(type: ContentDraftTargetType) {
  const labels: Record<ContentDraftTargetType, string> = {
    SERVICE: "Hizmet",
    CITY_SERVICE_LANDING: "Şehir + Hizmet Landing",
    ARTICLE: "Makale",
    FAQ: "SSS",
    GLOSSARY: "Hukuk Sözlüğü",
    CALCULATOR: "Hesaplama Aracı"
  };
  return labels[type];
}

function statusLabel(status: ContentDraftStatus) {
  const labels: Record<ContentDraftStatus, string> = {
    AI_DRAFT: "AI Taslak",
    EDITOR_REVIEW: "Editör İncelemesi",
    LAWYER_REVIEW: "Avukat Onayı",
    APPROVED: "Yayına Hazır",
    PUBLISHED: "Yayında",
    REJECTED: "Reddedildi",
    ARCHIVED: "Arşiv"
  };
  return labels[status];
}

function canCreateDraft(role: Role) {
  return ["SUPER_ADMIN", "ADMIN", "ASSISTANT"].includes(role);
}

function canEditDraft(role: Role, status?: ContentDraftStatus) {
  const roleAllowed = ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role);
  const statusAllowed = !status || (status !== ContentDraftStatus.PUBLISHED && status !== ContentDraftStatus.ARCHIVED);
  return roleAllowed && statusAllowed;
}

function canSendEditor(status: ContentDraftStatus, role: Role) {
  return ["AI_DRAFT", "REJECTED"].includes(status) && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role);
}

function canSendLawyer(status: ContentDraftStatus, role: Role) {
  return status === "EDITOR_REVIEW" && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role);
}

function canApprove(status: ContentDraftStatus, role: Role) {
  return status === "LAWYER_REVIEW" && ["SUPER_ADMIN", "ADMIN", "LAWYER"].includes(role);
}

function canPublish(status: ContentDraftStatus, role: Role) {
  return status === "APPROVED" && ["SUPER_ADMIN", "ADMIN"].includes(role);
}

function canReject(status: ContentDraftStatus, role: Role) {
  return ["LAWYER_REVIEW", "APPROVED"].includes(status) && ["SUPER_ADMIN", "ADMIN", "LAWYER"].includes(role);
}

function canArchive(role: Role) {
  return ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role);
}

function readWorkflowMetadata(value: Prisma.JsonValue | null): WorkflowMetadata {
  if (!isRecord(value) || !isRecord(value.contentWorkflow)) return {};
  const workflow = value.contentWorkflow;
  const indexMode = workflow.indexMode === IndexMode.INDEX || workflow.indexMode === IndexMode.NOINDEX ? workflow.indexMode : undefined;
  return {
    slug: typeof workflow.slug === "string" ? workflow.slug : undefined,
    seoTitle: typeof workflow.seoTitle === "string" ? workflow.seoTitle : undefined,
    canonical: typeof workflow.canonical === "string" ? workflow.canonical : undefined,
    indexMode,
    processSteps: asUnknownStringArray(workflow.processSteps),
    requiredDocuments: asUnknownStringArray(workflow.requiredDocuments),
    localIntro: typeof workflow.localIntro === "string" ? workflow.localIntro : undefined,
    localExamples: asUnknownStringArray(workflow.localExamples)
  };
}

function publishGatePreview(draft: DraftRow, metadata: WorkflowMetadata) {
  const issues: string[] = [];
  const text = [
    draft.generatedTitle,
    metadata.seoTitle,
    draft.generatedMetaDescription,
    draft.generatedSummary,
    draft.generatedContent,
    metadata.localIntro,
    ...(metadata.localExamples ?? [])
  ].filter(Boolean).join(" ");

  if (draft.status !== ContentDraftStatus.APPROVED) issues.push("Avukat onayı tamamlanmadan yayınlanamaz.");
  if (!draft.generatedTitle?.trim()) issues.push("Başlık zorunlu.");
  if (!draft.generatedContent?.trim() || countWords(draft.generatedContent) < 70) issues.push("Ana içerik çok kısa.");
  if (!(metadata.seoTitle || draft.generatedTitle)?.trim()) issues.push("SEO title zorunlu.");
  if (!draft.generatedMetaDescription?.trim()) issues.push("Meta description zorunlu.");
  if (draft.targetType === ContentDraftTargetType.CITY_SERVICE_LANDING) {
    const hasLocalSignal = Boolean(
      metadata.localIntro?.trim() ||
      metadata.localExamples?.length ||
      (draft.city?.name && text.toLocaleLowerCase("tr-TR").includes(draft.city.name.toLocaleLowerCase("tr-TR")))
    );
    if (!draft.city || !draft.serviceArea) issues.push("Şehir + hizmet landing için şehir ve hizmet seçilmeli.");
    if (!hasLocalSignal) issues.push("Şehir landing için yerel giriş veya yerel örnek gerekli.");
  }
  if (hasDisallowedLegalClaim(text)) issues.push("Reklam yasağı, üstünlük veya sonuç garantisi riski taşıyan ifade var.");

  return issues;
}

function hasDisallowedLegalClaim(text: string) {
  const normalized = text.toLocaleLowerCase("tr-TR");
  if (/en iyi|rakipsiz|%100|yüzde yüz|kesin kazan|mutlaka kazan|sonu[cç] garantisi|en h[ıi]zl[ıi]|en etkili/.test(normalized)) return true;
  const hasGuarantee = /garanti|garantili/.test(normalized);
  const safeGuaranteeContext = /garanti (vermez|edilmez|yoktur)|garantisi vermez|garanti niteli[ğg]inde de[ğg]ildir/.test(normalized);
  return hasGuarantee && !safeGuaranteeContext;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asUnknownStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}

function countWords(value: string) {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function asStringArray(value: Prisma.JsonValue | null) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asFaqArray(value: Prisma.JsonValue | null) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      return typeof record.question === "string" && typeof record.answer === "string"
        ? { question: record.question, answer: record.answer }
        : null;
    })
    .filter((item): item is { question: string; answer: string } => Boolean(item));
}

function asLinkArray(value: Prisma.JsonValue | null) {
  if (!Array.isArray(value)) return [];
  const links: Array<{ title: string; href: string; description?: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.title !== "string" || typeof record.href !== "string") continue;
    links.push(typeof record.description === "string" ? { title: record.title, href: record.href, description: record.description } : { title: record.title, href: record.href });
  }
  return links;
}
