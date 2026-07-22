import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, FileSearch, Filter, RotateCcw } from "lucide-react";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import {
  canReadEditorialReviewCenter,
  contentQualityLabel,
  familyLabel,
  listReviewCenterItems,
  parseReviewCenterFilters,
  sourceTypeLabel,
  uniquenessQualityLabel,
  workflowStatusLabel
} from "@/lib/editorial/review-center-query-service";
import { EditorialReviewCenterError } from "@/lib/editorial/review-center-errors";
import { editorialContentFamilies } from "@/lib/editorial/content-family-registry";
import { editorialRevisionSourceTypes, editorialWorkflowStatuses } from "@/lib/editorial/workflow-contract";
import { reviewCenterPageSizes, reviewCenterQualityBands, reviewCenterSortDirections, reviewCenterSortFields, reviewCenterUpdatedRanges, type ReviewCenterListItem, type ReviewCenterListResult, type ReviewCenterQualityBand } from "@/lib/editorial/review-center-types";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PageHeader, SearchQuery, StatusPill, formatDateTime, queryValue } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "İçerik Onay Merkezi",
  robots: { index: false, follow: false }
};

type PageProps = { searchParams?: Promise<SearchQuery> };

export default async function EditorialReviewCenterPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await requireAdminSession("/admin/icerik-onay-merkezi");
  if (!canReadEditorialReviewCenter(session.role)) {
    return <ForbiddenState />;
  }

  const result = await readList(query);

  return (
    <div className="space-y-6">
      <PageHeader
        title="İçerik Onay Merkezi"
        description="Backfill ile taşınan içerikleri salt okunur şekilde inceleyin; kalite, kaynak ve yayın kapısı durumlarını aynı ekranda görün."
      />

      {"error" in result ? (
        <ErrorState message={result.error} />
      ) : (
        <>
          <SummaryGrid result={result} />
          <Filters query={query} result={result} />
          <ResultMeta result={result} />
          <DesktopTable items={result.items} />
          <MobileCards items={result.items} />
          <Pagination result={result} query={query} />
        </>
      )}
    </div>
  );
}

async function readList(query: SearchQuery): Promise<ReviewCenterListResult | { error: string }> {
  try {
    return await listReviewCenterItems(parseReviewCenterFilters(query));
  } catch (error) {
    if (error instanceof EditorialReviewCenterError) return { error: "Filtre veya sayfalama değeri geçersiz. Lütfen filtreleri temizleyip tekrar deneyin." };
    return { error: "İçerik onay merkezi verisi güvenli şekilde okunamadı." };
  }
}

function SummaryGrid({ result }: { result: ReviewCenterListResult }) {
  const items = result.items;
  const cards = [
    { label: "Listelenen", value: result.total, description: "Filtreye uyan kayıt" },
    { label: "İnceleme bekleyen", value: items.filter((item) => item.workflowStatus === "IN_REVIEW").length, description: "Avukat inceleme kuyruğu" },
    { label: "Yayına hazır", value: items.filter((item) => item.publicationGate.publishReady).length, description: "Onay ve gate tamam" },
    { label: "Kaynak eksiği", value: items.filter((item) => item.sourceMissing).length, description: "Kaynak kontrolü gerekli" },
    { label: "Kalite iyileştirmesi", value: items.filter((item) => item.contentQualityBand === "needs_improvement" || item.uniquenessQualityBand === "needs_improvement" || item.contentQualityBand === "unmeasured" || item.uniquenessQualityBand === "unmeasured").length, description: "Skor veya ölçüm eksik" },
    { label: "Yayındaki", value: items.filter((item) => item.workflowStatus === "PUBLISHED").length, description: "Canonical publication kaydı" }
  ];
  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="İçerik onay özeti">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border border-white/70 bg-white p-4 shadow-sm">
          <p className="text-sm text-muted-foreground">{card.label}</p>
          <p className="mt-2 text-3xl font-semibold text-foreground">{card.value}</p>
          <p className="mt-1 text-sm text-muted-foreground">{card.description}</p>
        </div>
      ))}
    </section>
  );
}

function Filters({ query, result }: { query: SearchQuery; result: ReviewCenterListResult }) {
  return (
    <section className="rounded-lg border border-white/70 bg-white p-4 shadow-sm" aria-labelledby="filters-heading">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="filters-heading" className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Filter className="h-5 w-5" aria-hidden />
            Filtreler
          </h2>
          <p className="text-sm text-muted-foreground">{result.activeFilterCount} aktif filtre</p>
        </div>
        <Link href="/admin/icerik-onay-merkezi" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
          <RotateCcw className="mr-2 h-4 w-4" aria-hidden />
          Filtreleri temizle
        </Link>
      </div>
      <form className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4" action="/admin/icerik-onay-merkezi">
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Arama</span>
          <Input name="q" defaultValue={queryValue(query, "q")} minLength={2} maxLength={80} placeholder="Başlık veya özet" />
        </label>
        <SelectField name="family" label="Aile" value={queryValue(query, "family")} options={[["", "Tümü"], ...editorialContentFamilies.map((family) => [family, familyLabel(family)] as const)]} />
        <SelectField name="status" label="Durum" value={queryValue(query, "status")} options={[["", "Tümü"], ...editorialWorkflowStatuses.map((status) => [status, workflowStatusLabel(status)] as const)]} />
        <SelectField name="source" label="Revision kaynağı" value={queryValue(query, "source")} options={[["", "Tümü"], ...editorialRevisionSourceTypes.map((source) => [source, sourceTypeLabel(source)] as const)]} />
        <SelectField name="contentBand" label="Kalite bandı" value={queryValue(query, "contentBand")} options={[["", "Tümü"], ...reviewCenterQualityBands.map((band) => [band, contentQualityLabelForBand(band)] as const)]} />
        <SelectField name="uniquenessBand" label="Özgünlük bandı" value={queryValue(query, "uniquenessBand")} options={[["", "Tümü"], ...reviewCenterQualityBands.map((band) => [band, uniquenessQualityLabelForBand(band)] as const)]} />
        <SelectField name="gate" label="Yayın kapısı" value={queryValue(query, "gate")} options={[["", "Tümü"], ["blocked", "Yayına hazır değil"], ["ready", "Yayına hazır"]]} />
        <SelectField name="legacy" label="Legacy public" value={queryValue(query, "legacy")} options={[["", "Tümü"], ["active", "Aktif"], ["inactive", "Pasif"]]} />
        <SelectField name="updated" label="Güncelleme" value={queryValue(query, "updated")} options={reviewCenterUpdatedRanges.map((range) => [range, updatedLabel(range)] as const)} />
        <SelectField name="sort" label="Sıralama" value={queryValue(query, "sort") || "updatedAt"} options={reviewCenterSortFields.map((field) => [field, sortLabel(field)] as const)} />
        <SelectField name="direction" label="Yön" value={queryValue(query, "direction") || "desc"} options={reviewCenterSortDirections.map((direction) => [direction, direction === "desc" ? "Azalan" : "Artan"] as const)} />
        <SelectField name="pageSize" label="Sayfa boyutu" value={queryValue(query, "pageSize") || "20"} options={reviewCenterPageSizes.map((size) => [String(size), `${size} kayıt`] as const)} />
        <div className="md:col-span-2 xl:col-span-4">
          <button className={buttonVariants({ className: "min-h-11 w-full sm:w-auto" })} type="submit">
            Filtrele
          </button>
        </div>
      </form>
    </section>
  );
}

function ResultMeta({ result }: { result: ReviewCenterListResult }) {
  return (
    <div aria-live="polite" className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-950">
      {result.total} sonuç bulundu. Sayfa {result.page}/{result.pageCount}. Liste sorgusu {result.queryCount} bounded okuma ile üretildi.
    </div>
  );
}

function DesktopTable({ items }: { items: ReviewCenterListItem[] }) {
  return (
    <section className="hidden rounded-lg border bg-white shadow-sm lg:block" aria-label="İçerik listesi">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b bg-secondary">
            {["İçerik", "Aile", "Şehir/Hizmet", "Durum", "Skor", "Kaynak/Risk", "Kontrol", "Bağlantılar"].map((heading) => (
              <th key={heading} className="px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.length ? items.map((item) => (
            <tr key={item.editorialItemId} className="border-b last:border-b-0">
              <td className="max-w-sm px-4 py-4 align-top">
                <div className="font-medium text-foreground">{item.title}</div>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.summary ?? "Özet bulunmuyor."}</p>
              </td>
              <td className="px-4 py-4 align-top"><StatusPill tone="muted">{item.familyLabel}</StatusPill></td>
              <td className="px-4 py-4 align-top text-muted-foreground">{item.cityServiceLabel ?? "-"}</td>
              <td className="px-4 py-4 align-top">
                <div className="grid gap-2">
                  <StatusPill tone={item.workflowStatus === "IN_REVIEW" ? "warning" : "muted"}>{item.workflowStatusLabel}</StatusPill>
                  <span className="text-xs text-muted-foreground">Rev. {item.revisionNumber ?? "-"} / {sourceTypeLabel(item.revisionSource)}</span>
                </div>
              </td>
              <td className="px-4 py-4 align-top">
                <ScoreStack item={item} />
              </td>
              <td className="px-4 py-4 align-top">
                <div className="grid gap-1.5">
                  <StatusPill tone={item.sourceMissing ? "danger" : "warning"}>{item.sourceStatusLabel}</StatusPill>
                  <StatusPill tone={item.legalRiskLabel.includes("Yüksek") ? "danger" : "warning"}>{item.legalRiskLabel}</StatusPill>
                </div>
              </td>
              <td className="px-4 py-4 align-top">
                <div className="grid gap-2">
                  <StatusPill tone={item.lawyerChecklistCount > 0 ? "default" : "warning"}>{item.lawyerChecklistCount} madde</StatusPill>
                  <span className="text-xs text-muted-foreground">{formatDateTime(item.updatedAt)}</span>
                </div>
              </td>
              <td className="px-4 py-4 align-top">
                <div className="flex flex-wrap gap-2">
                  <Link href={`/admin/icerik-onay-merkezi/${item.editorialItemId}/duzenle`} className={buttonVariants({ variant: "outline", size: "sm", className: "min-h-11" })}>Düzenle</Link>
                  <Link href={`/admin/icerik-onay-merkezi/${item.editorialItemId}`} className={buttonVariants({ variant: "outline", size: "sm", className: "min-h-11" })}>İncele</Link>
                  {item.publicHref ? <Link href={item.publicHref} target="_blank" className={buttonVariants({ variant: "outline", size: "sm", className: "min-h-11" })}>Public</Link> : null}
                </div>
              </td>
            </tr>
          )) : (
            <tr><td colSpan={8} className="px-4 py-8 text-muted-foreground">Filtreye uygun içerik bulunamadı.</td></tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function MobileCards({ items }: { items: ReviewCenterListItem[] }) {
  return (
    <section className="grid gap-3 lg:hidden" aria-label="Mobil içerik listesi">
      {items.length ? items.map((item) => (
        <article key={item.editorialItemId} className="rounded-lg border bg-white p-4 shadow-sm">
          <div className="flex flex-wrap gap-2">
            <StatusPill tone="muted">{item.familyLabel}</StatusPill>
            <StatusPill tone={item.workflowStatus === "IN_REVIEW" ? "warning" : "muted"}>{item.workflowStatusLabel}</StatusPill>
          </div>
          <h2 className="mt-3 line-clamp-3 text-base font-semibold text-foreground">{item.title}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{item.cityServiceLabel ?? item.familyLabel}</p>
          <div className="mt-3 grid gap-2 text-sm">
            <ScoreStack item={item} />
            <GateBadges item={item} />
            <span className="text-xs text-muted-foreground">Kontrol maddesi: {item.lawyerChecklistCount}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={`/admin/icerik-onay-merkezi/${item.editorialItemId}/duzenle`} className={buttonVariants({ variant: "outline", className: "min-h-11" })}>Düzenle</Link>
            <Link href={`/admin/icerik-onay-merkezi/${item.editorialItemId}`} className={buttonVariants({ className: "min-h-11 flex-1" })}>İncele</Link>
            {item.publicHref ? <Link href={item.publicHref} target="_blank" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>Public</Link> : null}
          </div>
        </article>
      )) : (
        <EmptyState title="Sonuç bulunamadı" description="Filtreleri temizleyerek tüm inceleme kuyruğunu yeniden görüntüleyebilirsiniz." />
      )}
    </section>
  );
}

function Pagination({ result, query }: { result: ReviewCenterListResult; query: SearchQuery }) {
  const previous = Math.max(1, result.page - 1);
  const next = Math.min(result.pageCount, result.page + 1);
  return (
    <nav className="flex items-center justify-between rounded-lg border bg-white p-3 shadow-sm" aria-label="Sayfalama">
      <Link className={buttonVariants({ variant: "outline", className: "min-h-11 aria-disabled:pointer-events-none aria-disabled:opacity-50" })} aria-disabled={result.page <= 1} href={hrefWithPage(query, previous)}>Önceki</Link>
      <span className="text-sm text-muted-foreground">Sayfa {result.page} / {result.pageCount}</span>
      <Link className={buttonVariants({ variant: "outline", className: "min-h-11 aria-disabled:pointer-events-none aria-disabled:opacity-50" })} aria-disabled={result.page >= result.pageCount} href={hrefWithPage(query, next)}>Sonraki</Link>
    </nav>
  );
}

function ScoreStack({ item }: { item: ReviewCenterListItem }) {
  return (
    <div className="grid gap-1 text-xs">
      <span>Kalite: <strong>{score(item.contentScore)}</strong> - {item.contentQualityLabel}</span>
      <span>Özgünlük: <strong>{score(item.uniquenessScore)}</strong> - {item.uniquenessQualityLabel}</span>
    </div>
  );
}

function GateBadges({ item }: { item: ReviewCenterListItem }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <StatusPill tone={item.publicationGate.qualitySuitable ? "default" : "warning"}>İçerik kalitesi {item.publicationGate.qualitySuitable ? "uygun" : "eksik"}</StatusPill>
      <StatusPill tone={item.publicationGate.legalApprovalPending ? "warning" : "default"}>{item.publicationGate.legalApprovalPending ? "Hukuki onay bekliyor" : "Hukuki onay var"}</StatusPill>
      <StatusPill tone={item.publicationGate.technicalMissing ? "warning" : "default"}>{item.publicationGate.technicalMissing ? "Teknik kontrol eksik" : "Teknik kontrol uygun"}</StatusPill>
      <StatusPill tone={item.legacyServingActive ? "default" : "muted"}>{item.legacyServingActive ? "Legacy public aktif" : "Legacy public pasif"}</StatusPill>
      <StatusPill tone={item.publicationGate.publishReady ? "default" : "muted"}>{item.publicationGate.publishReady ? "Yayına hazır" : "Yayına hazır değil"}</StatusPill>
    </div>
  );
}

function SelectField({ name, label, value, options }: { name: string; label: string; value: string; options: ReadonlyArray<readonly [string, string]> }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      <span>{label}</span>
      <Select name={name} defaultValue={value}>
        {options.map(([optionValue, optionLabel]) => <option key={`${name}-${optionValue}`} value={optionValue}>{optionLabel}</option>)}
      </Select>
    </label>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-lg border border-dashed bg-white p-6 text-center">
      <FileSearch className="mx-auto h-8 w-8 text-bronze-700" aria-hidden />
      <h2 className="mt-3 font-semibold text-foreground">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-950">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div>
          <h2 className="font-semibold">Güvenli okuma tamamlanamadı</h2>
          <p className="mt-1">{message}</p>
          <Link href="/admin/icerik-onay-merkezi" className="mt-3 inline-flex items-center font-medium underline">Filtreleri temizle</Link>
        </div>
      </div>
    </div>
  );
}

function ForbiddenState() {
  return (
    <div className="rounded-lg border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Yetkisiz erişim</h1>
      <p className="mt-2 text-sm text-muted-foreground">Bu içerik merkezi yalnız yetkili admin, editör ve avukat rolleri tarafından görüntülenebilir.</p>
    </div>
  );
}

function score(value: number | null) {
  return value === null ? "Ölçülmemiş" : String(value);
}

function hrefWithPage(query: SearchQuery, page: number) {
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value && key !== "page") params.set(key, value);
  }
  params.set("page", String(page));
  return `/admin/icerik-onay-merkezi?${params.toString()}`;
}

function contentQualityLabelForBand(band: ReviewCenterQualityBand) {
  if (band === "unmeasured") return contentQualityLabel(null);
  if (band === "needs_improvement") return contentQualityLabel(60);
  if (band === "threshold") return contentQualityLabel(75);
  if (band === "strong") return contentQualityLabel(90);
  return contentQualityLabel(98);
}

function uniquenessQualityLabelForBand(band: ReviewCenterQualityBand) {
  if (band === "unmeasured") return uniquenessQualityLabel(null);
  if (band === "needs_improvement") return uniquenessQualityLabel(40);
  if (band === "threshold") return uniquenessQualityLabel(65);
  if (band === "strong") return uniquenessQualityLabel(80);
  return uniquenessQualityLabel(95);
}

function updatedLabel(value: string) {
  if (value === "7d") return "Son 7 gün";
  if (value === "30d") return "Son 30 gün";
  if (value === "90d") return "Son 90 gün";
  return "Tümü";
}

function sortLabel(value: string) {
  const labels: Record<string, string> = {
    updatedAt: "Son güncelleme",
    createdAt: "Oluşturma tarihi",
    contentScore: "Kalite skoru",
    uniquenessScore: "Özgünlük skoru",
    contentFamily: "Aile",
    workflowStatus: "Durum"
  };
  return labels[value] ?? value;
}
