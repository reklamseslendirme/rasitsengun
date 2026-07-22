import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, Lock } from "lucide-react";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import { canReadEditorialReviewCenter, getReviewCenterDetail, sourceTypeLabel } from "@/lib/editorial/review-center-query-service";
import { EditorialReviewCenterError } from "@/lib/editorial/review-center-errors";
import { publishEditorialRevisionAction, requestEditorialChangesAction, reviewEditorialRevisionAction } from "@/app/actions/editorial-revision-actions";
import { createEditorialRevisionCsrfToken, createEditorialRevisionIdempotencyKey, editorialRevisionMutationUiEnabled } from "@/lib/editorial/revision-action-helpers";
import { buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormCard, StatusPill, formatDateTime } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Icerik Detayi",
  robots: { index: false, follow: false }
};

type PageProps = { params: Promise<{ itemId: string }> };

export default async function EditorialReviewDetailPage({ params }: PageProps) {
  const session = await requireAdminSession("/admin/icerik-onay-merkezi");
  if (!canReadEditorialReviewCenter(session.role)) {
    return <ForbiddenState />;
  }
  const { itemId } = await params;
  const detail = await readDetail(itemId);
  if (!detail) notFound();
  const mutationEnabled = editorialRevisionMutationUiEnabled();
  const csrfToken = createEditorialRevisionCsrfToken(session, detail.editorialItemId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href="/admin/icerik-onay-merkezi" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden />
          Listeye don
        </Link>
        <div className="flex flex-col gap-2 sm:flex-row">
          {detail.publicHref ? (
            <Link href={detail.publicHref} target="_blank" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden />
              Public sayfayi ac
            </Link>
          ) : null}
          <Link href={`/admin/icerik-onay-merkezi/${detail.editorialItemId}/duzenle`} className={buttonVariants({ className: "min-h-11" })}>
            Duzenle
          </Link>
        </div>
      </div>

      <section className="rounded-lg border border-white/70 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <StatusPill tone="muted">{detail.familyLabel}</StatusPill>
          <StatusPill tone="warning">{detail.workflowStatusLabel}</StatusPill>
          <StatusPill tone={detail.legacyServingActive ? "default" : "muted"}>{detail.legacyServingActive ? "Legacy public aktif" : "Legacy public pasif"}</StatusPill>
          <StatusPill tone="warning">{detail.legalReapprovalRequired ? "Avukat onayi bekliyor" : "Avukat onayi var"}</StatusPill>
        </div>
        <h1 className="mt-4 text-2xl font-semibold text-foreground">{detail.title}</h1>
        <p className="mt-2 max-w-4xl text-sm leading-6 text-muted-foreground">{detail.summary ?? "Bu revision icin ozet bulunmuyor."}</p>
        <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <Info label="Revision" value={detail.revisionNumber ? String(detail.revisionNumber) : "-"} />
          <Info label="Item version" value={String(detail.version)} />
          <Info label="Revision kaynagi" value={sourceTypeLabel(detail.revisionSource)} />
          <Info label="Target durumu" value={detail.targetState === "LINKED" ? "Bagli" : "Legacy target eksik"} />
        </dl>
      </section>

      <section className="grid gap-6 xl:grid-cols-[1fr_0.8fr]">
        <FormCard title="Icerik" description="Guncel revision guvenli plain-text sunumla gosterilir; HTML calistirilmaz.">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">Guncel revision basligi</h2>
              <p className="mt-1 text-sm text-muted-foreground">{detail.title}</p>
            </div>
            <div>
              <h2 className="text-base font-semibold">Ana icerik</h2>
              <pre className="mt-2 max-h-[42rem] overflow-auto whitespace-pre-wrap rounded-lg border bg-secondary/50 p-4 text-sm leading-6 text-foreground">{detail.content}</pre>
            </div>
            <SeoPreview metadata={detail.structuredMetadata} fallbackTitle={detail.title} publicHref={detail.publicHref} />
          </div>
        </FormCard>

        <div className="space-y-6">
          <FormCard title="Kalite ve ozgunluk" description="Skorlar DB snapshot degeridir; hukuki onay yerine gecmez.">
            <dl className="grid gap-3 text-sm">
              <Info label="Content score" value={score(detail.contentScore)} />
              <Info label="Kalite bandi" value={detail.contentQualityLabel} />
              <Info label="Uniqueness score" value={score(detail.uniquenessScore)} />
              <Info label="Ozgunluk bandi" value={detail.uniquenessQualityLabel} />
              <Info label="Yeni insan revision skoru" value="Yeniden Olcum Gerekli" />
            </dl>
          </FormCard>

          <FormCard title="Publication gate readiness" description="Bu faz yalniz salt okunur checklist gosterir.">
            <Checklist rows={[
              ["Guncel revision mevcut", detail.publicationGate.checklist.currentRevision],
              ["Content score en az 70", detail.publicationGate.checklist.contentScore],
              ["Uniqueness score en az 60", detail.publicationGate.checklist.uniquenessScore],
              ["Kaynak gereksinimi karsilandi", detail.publicationGate.checklist.sourceRequirements],
              ["Hukuki risk kontrolu", detail.publicationGate.checklist.legalRisk],
              ["Teknik SEO kontrolu", detail.publicationGate.checklist.technicalSeo],
              ["Canonical hazir", detail.publicationGate.checklist.canonical],
              ["Schema hazir", detail.publicationGate.checklist.schema],
              ["Slug hazir", detail.publicationGate.checklist.slug],
              ["Ic link plani hazir", detail.publicationGate.checklist.internalLinks],
              ["Public visibility uygun", detail.publicationGate.checklist.publicVisibility],
              ["Guncel avukat onayi mevcut", detail.publicationGate.checklist.legalApproval],
              ["Yayin plani veya publication kosulu uygun", detail.publicationGate.checklist.publicationCondition]
            ]} />
          </FormCard>

          <FormCard title="Duzeltme talebi" description={mutationEnabled ? "Current revision icin duzeltme talebi olusturur." : "Bu islem feature flag acilinca etkinlesir."}>
            {mutationEnabled && session.role === "LAWYER" ? (
              <form action={requestEditorialChangesAction} className="grid gap-3">
                <input type="hidden" name="itemId" value={detail.editorialItemId} />
                <input type="hidden" name="expectedItemVersion" value={detail.version} />
                <input type="hidden" name="expectedCurrentRevisionNumber" value={detail.revisionNumber ?? ""} />
                <input type="hidden" name="idempotencyKey" value={createEditorialRevisionIdempotencyKey("changes")} />
                <input type="hidden" name="csrfToken" value={csrfToken} />
                <label className="grid gap-1.5 text-sm font-medium">
                  <span>Gerekce</span>
                  <Textarea name="reason" minLength={10} maxLength={2000} required />
                </label>
                <button className={buttonVariants({ variant: "outline", className: "min-h-11 justify-start" })} type="submit">Duzeltme iste</button>
              </form>
            ) : (
              <button type="button" disabled className={buttonVariants({ variant: "outline", className: "min-h-11 justify-start disabled:pointer-events-none disabled:opacity-55" })}>
                <Lock className="mr-2 h-4 w-4" aria-hidden />
                Duzeltme iste - yalniz avukat
              </button>
            )}
          </FormCard>
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <FormCard title="Teknik SEO">
          <Checklist rows={[
            ["Slug hazir", detail.technicalSeo.slugReady],
            ["Canonical hazir", detail.technicalSeo.canonicalReady],
            ["Schema hazir", detail.technicalSeo.schemaReady],
            ["Ic link durumu", detail.technicalSeo.internalLinksReady],
            ["Sitemap/index legacy durumu", detail.technicalSeo.sitemapIndexLegacyReady],
            ["Canonical publication durumu", detail.technicalSeo.canonicalPublicationReady]
          ]} />
        </FormCard>

        <FormCard title="Operasyonel aksiyonlar" description="Avukat onayi yayin yapmaz; admin yayin icin guncel onay ve publication gate gerekir.">
          <div className="grid gap-3">
            <ReviewActionForm enabled={mutationEnabled && session.role === "LAWYER"} detail={detail} csrfToken={csrfToken} decision="APPROVED" label="Hukuken onayla" />
            <ReviewActionForm enabled={mutationEnabled && session.role === "LAWYER"} detail={detail} csrfToken={csrfToken} decision="CHANGES_REQUESTED" label="Degisiklik iste" withReason />
            <ReviewActionForm enabled={mutationEnabled && session.role === "LAWYER"} detail={detail} csrfToken={csrfToken} decision="REJECTED" label="Reddet" withReason />
            <PublishActionForm enabled={mutationEnabled && (session.role === "SUPER_ADMIN" || session.role === "ADMIN") && detail.publicationGate.publishReady} detail={detail} csrfToken={csrfToken} />
          </div>
        </FormCard>
      </section>

      <section className="grid gap-6 xl:grid-cols-3">
        <HistoryCard title="Revision gecmisi" items={detail.revisions.map((revision) => `Rev. ${revision.revisionNumber} - ${sourceTypeLabel(revision.sourceType)} - ${formatDateTime(revision.createdAt)}`)} empty="Revision bulunamadi." />
        <HistoryCard title="Approval gecmisi" items={detail.approvals.map((approval) => `${approval.decision} - ${approval.reviewerLabel} - ${formatDateTime(approval.createdAt)}`)} empty="Henuz onay kaydi yok." />
        <HistoryCard title="Publication gecmisi" items={detail.publications.map((publication) => `${publication.action} - ${publication.performerLabel} - ${formatDateTime(publication.createdAt)}`)} empty="Henuz publication kaydi yok." />
      </section>

      <FormCard title="Audit gecmisi" description="Backfill ve sonraki guvenli kayitlar salt okunur listelenir.">
        <div className="grid gap-2">
          {detail.auditHistory.length ? detail.auditHistory.map((entry, index) => (
            <div key={`${entry.kind}-${index}`} className="rounded-lg border bg-secondary/40 px-4 py-3 text-sm">
              <div className="font-medium">{entry.label}</div>
              <div className="text-muted-foreground">{entry.description} - {formatDateTime(entry.createdAt)}</div>
            </div>
          )) : <p className="text-sm text-muted-foreground">Audit kaydi bulunamadi.</p>}
        </div>
      </FormCard>
    </div>
  );
}

function ReviewActionForm({ enabled, detail, csrfToken, decision, label, withReason = false }: { enabled: boolean; detail: Awaited<ReturnType<typeof readDetail>> & {}; csrfToken: string; decision: "APPROVED" | "CHANGES_REQUESTED" | "REJECTED"; label: string; withReason?: boolean }) {
  if (!detail) return null;
  if (!enabled) {
    return <button type="button" disabled className={buttonVariants({ variant: "outline", className: "min-h-11 justify-start disabled:pointer-events-none disabled:opacity-55" })}><Lock className="mr-2 h-4 w-4" aria-hidden />{label}</button>;
  }
  return (
    <form action={reviewEditorialRevisionAction} className="grid gap-2 rounded-lg border bg-secondary/30 p-3">
      <input type="hidden" name="itemId" value={detail.editorialItemId} />
      <input type="hidden" name="expectedItemVersion" value={detail.version} />
      <input type="hidden" name="expectedCurrentRevisionNumber" value={detail.revisionNumber ?? ""} />
      <input type="hidden" name="decision" value={decision} />
      <input type="hidden" name="idempotencyKey" value={createEditorialRevisionIdempotencyKey("review")} />
      <input type="hidden" name="csrfToken" value={csrfToken} />
      {withReason ? <Textarea name="reason" minLength={10} maxLength={2000} required placeholder="Gerekce" /> : null}
      <button className={buttonVariants({ variant: decision === "APPROVED" ? "default" : "outline", className: "min-h-11 justify-start" })} type="submit">{label}</button>
    </form>
  );
}

function PublishActionForm({ enabled, detail, csrfToken }: { enabled: boolean; detail: Awaited<ReturnType<typeof readDetail>> & {}; csrfToken: string }) {
  if (!detail) return null;
  if (!enabled) {
    return <button type="button" disabled className={buttonVariants({ variant: "outline", className: "min-h-11 justify-start disabled:pointer-events-none disabled:opacity-55" })}><Lock className="mr-2 h-4 w-4" aria-hidden />Yayinla - guncel avukat onayi ve gate gerekli</button>;
  }
  return (
    <form action={publishEditorialRevisionAction}>
      <input type="hidden" name="itemId" value={detail.editorialItemId} />
      <input type="hidden" name="expectedItemVersion" value={detail.version} />
      <input type="hidden" name="expectedCurrentRevisionNumber" value={detail.revisionNumber ?? ""} />
      <input type="hidden" name="idempotencyKey" value={createEditorialRevisionIdempotencyKey("publish")} />
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <button className={buttonVariants({ className: "min-h-11 w-full justify-start" })} type="submit">Yayinla</button>
    </form>
  );
}

function SeoPreview({ metadata, fallbackTitle, publicHref }: { metadata: unknown; fallbackTitle: string; publicHref: string | null }) {
  const record = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {};
  const seoTitle = typeof record.seoTitle === "string" ? record.seoTitle : fallbackTitle;
  const metaDescription = typeof record.metaDescription === "string" ? record.metaDescription : typeof record.description === "string" ? record.description : "Meta description hazirlanacak.";
  const slug = typeof record.slug === "string" ? record.slug : publicHref ?? "-";
  const canonical = typeof record.canonical === "string" ? record.canonical : publicHref ?? "-";
  const schema = record.schema && typeof record.schema === "object" ? Object.keys(record.schema).join(", ") : "Schema taslagi yok";
  const internalLinks = Array.isArray(record.internalLinks) ? record.internalLinks.length : 0;
  const sources = Array.isArray(record.sources) ? record.sources.length : 0;
  const lawyerChecks = Array.isArray(record.lawyerReviewChecklist) ? record.lawyerReviewChecklist.length : 0;
  return (
    <div className="grid gap-3 rounded-lg border bg-secondary/40 p-4 text-sm">
      <h2 className="text-base font-semibold">SEO ve avukat kontrol ozeti</h2>
      <Info label="SEO title" value={seoTitle} />
      <Info label="Meta description" value={metaDescription} />
      <Info label="Slug" value={slug} />
      <Info label="Canonical" value={canonical} />
      <Info label="Schema ozeti" value={schema} />
      <Info label="Ic link sayisi" value={String(internalLinks)} />
      <Info label="Kaynak alani" value={sources > 0 ? `${sources} kaynak alani` : "Kaynak eksigi isaretli"} />
      <Info label="Avukat kontrol maddesi" value={String(lawyerChecks)} />
    </div>
  );
}

async function readDetail(itemId: string) {
  try {
    return await getReviewCenterDetail(itemId);
  } catch (error) {
    if (error instanceof EditorialReviewCenterError && error.code === "ITEM_NOT_FOUND") return null;
    if (error instanceof EditorialReviewCenterError && (error.code === "CURRENT_REVISION_MISSING" || error.code === "TARGET_LINK_MISSING")) return null;
    throw error;
  }
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-secondary/40 px-3 py-2">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-foreground">{value}</dd>
    </div>
  );
}

function Checklist({ rows }: { rows: Array<[string, boolean]> }) {
  return (
    <ul className="grid gap-2 text-sm">
      {rows.map(([label, passed]) => (
        <li key={label} className="flex items-center justify-between gap-3 rounded-lg border bg-secondary/40 px-3 py-2">
          <span>{label}</span>
          <StatusPill tone={passed ? "default" : "warning"}>{passed ? "Tamam" : "Bekliyor"}</StatusPill>
        </li>
      ))}
    </ul>
  );
}

function HistoryCard({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <FormCard title={title}>
      <div className="grid gap-2 text-sm">
        {items.length ? items.map((item) => <div key={item} className="rounded-lg border bg-secondary/40 px-3 py-2">{item}</div>) : <p className="text-muted-foreground">{empty}</p>}
      </div>
    </FormCard>
  );
}

function ForbiddenState() {
  return (
    <div className="rounded-lg border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Yetkisiz erisim</h1>
      <p className="mt-2 text-sm text-muted-foreground">Bu icerik detayini goruntuleme yetkiniz yok.</p>
    </div>
  );
}

function score(value: number | null) {
  return value === null ? "Olculmemis" : String(value);
}
