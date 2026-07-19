import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, Lock } from "lucide-react";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import { canReadEditorialReviewCenter, getReviewCenterDetail, sourceTypeLabel } from "@/lib/editorial/review-center-query-service";
import { EditorialReviewCenterError } from "@/lib/editorial/review-center-errors";
import { buttonVariants } from "@/components/ui/button";
import { FormCard, StatusPill, formatDateTime } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "İçerik Detayı",
  robots: { index: false, follow: false }
};

type PageProps = { params: Promise<{ itemId: string }> };

export default async function EditorialReviewDetailPage({ params }: PageProps) {
  const session = await requireAdminSession("/admin/icerik-onay-merkezi");
  if (!canReadEditorialReviewCenter(session.role)) {
    return (
      <div className="rounded-lg border bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold">Yetkisiz erişim</h1>
        <p className="mt-2 text-sm text-muted-foreground">Bu içerik detayını görüntüleme yetkiniz yok.</p>
      </div>
    );
  }
  const { itemId } = await params;
  const detail = await readDetail(itemId);
  if (!detail) notFound();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href="/admin/icerik-onay-merkezi" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden />
          Listeye dön
        </Link>
        {detail.publicHref ? (
          <Link href={detail.publicHref} target="_blank" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
            <ExternalLink className="mr-2 h-4 w-4" aria-hidden />
            Mevcut public sayfayı aç
          </Link>
        ) : null}
      </div>

      <section className="rounded-lg border border-white/70 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <StatusPill tone="muted">{detail.familyLabel}</StatusPill>
          <StatusPill tone="warning">{detail.workflowStatusLabel}</StatusPill>
          <StatusPill tone={detail.legacyServingActive ? "default" : "muted"}>{detail.legacyServingActive ? "Legacy public aktif" : "Legacy public pasif"}</StatusPill>
          <StatusPill tone="warning">{detail.legalReapprovalRequired ? "Avukat onayı bekliyor" : "Avukat onayı var"}</StatusPill>
        </div>
        <h1 className="mt-4 text-2xl font-semibold text-foreground">{detail.title}</h1>
        <p className="mt-2 max-w-4xl text-sm leading-6 text-muted-foreground">{detail.summary ?? "Bu revision için özet bulunmuyor."}</p>
        <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <Info label="Revision" value={detail.revisionNumber ? String(detail.revisionNumber) : "-"} />
          <Info label="Revision kaynağı" value={sourceTypeLabel(detail.revisionSource)} />
          <Info label="Son güncelleme" value={formatDateTime(detail.updatedAt)} />
          <Info label="Target durumu" value={detail.targetState === "LINKED" ? "Bağlı" : "Legacy target eksik"} />
        </dl>
      </section>

      <section className="grid gap-6 xl:grid-cols-[1fr_0.8fr]">
        <FormCard title="İçerik" description="Güncel revision güvenli plain-text sunumla gösterilir; HTML çalıştırılmaz.">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">Güncel revision başlığı</h2>
              <p className="mt-1 text-sm text-muted-foreground">{detail.title}</p>
            </div>
            <div>
              <h2 className="text-base font-semibold">Ana içerik</h2>
              <pre className="mt-2 max-h-[42rem] overflow-auto whitespace-pre-wrap rounded-lg border bg-secondary/50 p-4 text-sm leading-6 text-foreground">{detail.content}</pre>
            </div>
            <div>
              <h2 className="text-base font-semibold">Structured metadata</h2>
              <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-4 text-xs leading-5 text-slate-50">{JSON.stringify(detail.structuredMetadata ?? {}, null, 2)}</pre>
            </div>
          </div>
        </FormCard>

        <div className="space-y-6">
          <FormCard title="Kalite ve özgünlük" description="Skorlar DB snapshot değeridir; hukuki onay yerine geçmez.">
            <dl className="grid gap-3 text-sm">
              <Info label="Content score" value={score(detail.contentScore)} />
              <Info label="Kalite bandı" value={detail.contentQualityLabel} />
              <Info label="Uniqueness score" value={score(detail.uniquenessScore)} />
              <Info label="Özgünlük bandı" value={detail.uniquenessQualityLabel} />
              <Info label="İyileştirme notu" value="Bu alan sonraki revision fazında editör/avukat aksiyonlarıyla ele alınacaktır." />
            </dl>
          </FormCard>

          <FormCard title="Publication gate readiness" description="Bu faz yalnız salt okunur checklist gösterir.">
            <Checklist rows={[
              ["Güncel revision mevcut", detail.publicationGate.checklist.currentRevision],
              ["Content score en az 70", detail.publicationGate.checklist.contentScore],
              ["Uniqueness score en az 60", detail.publicationGate.checklist.uniquenessScore],
              ["Kaynak gereksinimi karşılandı", detail.publicationGate.checklist.sourceRequirements],
              ["Hukuki risk kontrolü", detail.publicationGate.checklist.legalRisk],
              ["Teknik SEO kontrolü", detail.publicationGate.checklist.technicalSeo],
              ["Canonical hazır", detail.publicationGate.checklist.canonical],
              ["Schema hazır", detail.publicationGate.checklist.schema],
              ["Slug hazır", detail.publicationGate.checklist.slug],
              ["İç link planı hazır", detail.publicationGate.checklist.internalLinks],
              ["Public visibility uygun", detail.publicationGate.checklist.publicVisibility],
              ["Güncel avukat onayı mevcut", detail.publicationGate.checklist.legalApproval],
              ["Yayın planı veya publication koşulu uygun", detail.publicationGate.checklist.publicationCondition]
            ]} />
          </FormCard>

          <FormCard title="Kaynak ve hukuki inceleme">
            <dl className="grid gap-3 text-sm">
              <Info label="Kaynak gereksinimi" value={detail.sourceSummary.required ? "Gerekli" : "Gerekli değil"} />
              <Info label="Kaynak durumu" value={detail.sourceSummary.satisfied ? "Karşılandı" : "Eksik"} />
              <Info label="Kaynak sayısı" value={String(detail.sourceSummary.sourceCount)} />
              <Info label="Kaynak türü özeti" value={detail.sourceSummary.sourceTypeSummary} />
              <Info label="Hukuki risk etiketi" value={detail.sourceSummary.legalRiskLabel} />
              <Info label="Avukat onayı" value={detail.approvalCount > 0 ? "Var" : "Henüz onay kaydı yok"} />
            </dl>
          </FormCard>
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <FormCard title="Teknik SEO">
          <Checklist rows={[
            ["Slug hazır", detail.technicalSeo.slugReady],
            ["Canonical hazır", detail.technicalSeo.canonicalReady],
            ["Schema hazır", detail.technicalSeo.schemaReady],
            ["İç link durumu", detail.technicalSeo.internalLinksReady],
            ["Sitemap/index legacy durumu", detail.technicalSeo.sitemapIndexLegacyReady],
            ["Canonical publication durumu", detail.technicalSeo.canonicalPublicationReady]
          ]} />
        </FormCard>

        <FormCard title="Gelecek faz aksiyonları" description="Bu butonlar POST/PATCH endpointine bağlı değildir.">
          <div className="grid gap-2">
            {["Düzenle", "Yeni revision oluştur", "Düzeltme iste", "Onayla", "Reddet", "Yayınla", "Zamanla", "Arşivle", "AI ile iyileştir"].map((label) => (
              <button key={label} type="button" disabled className={buttonVariants({ variant: "outline", className: "min-h-11 justify-start disabled:pointer-events-none disabled:opacity-55" })}>
                <Lock className="mr-2 h-4 w-4" aria-hidden />
                {label} - sonraki güvenli fazda etkinleşecek
              </button>
            ))}
          </div>
        </FormCard>
      </section>

      <section className="grid gap-6 xl:grid-cols-3">
        <HistoryCard title="Revision geçmişi" items={detail.revisions.map((revision) => `Rev. ${revision.revisionNumber} - ${sourceTypeLabel(revision.sourceType)} - ${formatDateTime(revision.createdAt)}`)} empty="Revision bulunamadı." />
        <HistoryCard title="Approval geçmişi" items={detail.approvals.map((approval) => `${approval.decision} - ${approval.reviewerLabel} - ${formatDateTime(approval.createdAt)}`)} empty="Henüz onay kaydı yok." />
        <HistoryCard title="Publication geçmişi" items={detail.publications.map((publication) => `${publication.action} - ${publication.performerLabel} - ${formatDateTime(publication.createdAt)}`)} empty="Henüz publication kaydı yok." />
      </section>

      <FormCard title="Audit geçmişi" description="Backfill ve sonraki güvenli kayıtlar salt okunur listelenir.">
        <div className="grid gap-2">
          {detail.auditHistory.length ? detail.auditHistory.map((entry, index) => (
            <div key={`${entry.kind}-${index}`} className="rounded-lg border bg-secondary/40 px-4 py-3 text-sm">
              <div className="font-medium">{entry.label}</div>
              <div className="text-muted-foreground">{entry.description} - {formatDateTime(entry.createdAt)}</div>
            </div>
          )) : <p className="text-sm text-muted-foreground">Audit kaydı bulunamadı.</p>}
        </div>
      </FormCard>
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

function score(value: number | null) {
  return value === null ? "Ölçülmemiş" : String(value);
}
