import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, ExternalLink, Lock } from "lucide-react";
import { requireAdminSession } from "@/lib/auth/admin-guard";
import { canReadEditorialReviewCenter, getReviewCenterDetail, sourceTypeLabel } from "@/lib/editorial/review-center-query-service";
import { EditorialReviewCenterError } from "@/lib/editorial/review-center-errors";
import { createHumanEditorialRevisionAction } from "@/app/actions/editorial-revision-actions";
import { createEditorialRevisionCsrfToken, createEditorialRevisionIdempotencyKey, editorialRevisionMutationUiEnabled } from "@/lib/editorial/revision-action-helpers";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormCard, PageHeader, formatDateTime } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Icerik Revision Duzenleme",
  robots: { index: false, follow: false }
};

type PageProps = { params: Promise<{ itemId: string }>; searchParams?: Promise<{ error?: string }> };

export default async function EditorialRevisionEditPage({ params, searchParams }: PageProps) {
  const session = await requireAdminSession("/admin/icerik-onay-merkezi");
  if (!canReadEditorialReviewCenter(session.role)) return <ForbiddenState />;
  const { itemId } = await params;
  const query = await searchParams;
  const detail = await readDetail(itemId);
  if (!detail) notFound();
  const mutationEnabled = editorialRevisionMutationUiEnabled();
  const csrfToken = createEditorialRevisionCsrfToken(session, detail.editorialItemId);

  return (
    <div className="space-y-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href={`/admin/icerik-onay-merkezi/${detail.editorialItemId}`} className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden />
          Detaya don
        </Link>
        {detail.publicHref ? (
          <Link href={detail.publicHref} target="_blank" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
            <ExternalLink className="mr-2 h-4 w-4" aria-hidden />
            Public sayfayi ac
          </Link>
        ) : null}
      </div>

      <PageHeader
        title="Revision duzenleme"
        description="Mevcut revision degistirilmez; kayit basarili olursa yeni HUMAN revision olusur ve kalite skorlari yeniden olcum bekler."
      />

      {query?.error ? <ErrorSummary code={query.error} /> : null}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Info label="Current revision" value={String(detail.revisionNumber ?? "-")} />
        <Info label="Item version" value={String(detail.version)} />
        <Info label="Durum" value={detail.workflowStatusLabel} />
        <Info label="Revision kaynagi" value={sourceTypeLabel(detail.revisionSource)} />
      </section>

      <FormCard title="Kalite durumu" description="Skorlar read-only snapshot'tir; insan revision olusunca yeni skorlar otomatik 100 yapilmaz.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Info label="Content score" value={score(detail.contentScore)} />
          <Info label="Uniqueness score" value={score(detail.uniquenessScore)} />
          <Info label="Yeni revision skoru" value="Yeniden Olcum Gerekli" />
        </div>
      </FormCard>

      <FormCard title="Yeni insan revision" description={mutationEnabled ? "Form submit edildiginde append-only revision olusturulur." : "Bu islem henuz gercek staging icin etkinlestirilmedi."}>
        <form action={mutationEnabled ? createHumanEditorialRevisionAction : undefined} className="grid gap-4">
          <input type="hidden" name="itemId" value={detail.editorialItemId} />
          <input type="hidden" name="expectedItemVersion" value={detail.version} />
          <input type="hidden" name="expectedCurrentRevisionNumber" value={detail.revisionNumber ?? ""} />
          <input type="hidden" name="idempotencyKey" value={createEditorialRevisionIdempotencyKey("revision")} />
          <input type="hidden" name="csrfToken" value={csrfToken} />

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Baslik</span>
            <Input name="title" defaultValue={detail.title} minLength={5} maxLength={180} required disabled={!mutationEnabled} />
          </label>

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Ozet</span>
            <Textarea name="summary" defaultValue={detail.summary ?? ""} maxLength={600} disabled={!mutationEnabled} />
          </label>

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Ana icerik</span>
            <Textarea name="content" defaultValue={detail.content} minLength={50} maxLength={120000} required disabled={!mutationEnabled} className="min-h-[28rem] font-mono text-sm" />
          </label>

          <label className="grid gap-1.5 text-sm font-medium">
            <span>Degisiklik ozeti</span>
            <Textarea name="changeSummary" minLength={10} maxLength={1000} required disabled={!mutationEnabled} placeholder="Bu revision'da yapilan insan duzenlemesini kisaca aciklayin." />
          </label>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <div className="flex gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
              <p>Yeni revision sonrasi contentScore ve uniquenessScore null kalir; publication gate fail-closed davranir ve avukat onayi yerine gecmez.</p>
            </div>
          </div>

          <div className="sticky bottom-0 -mx-1 flex flex-col gap-2 border-t bg-white/95 p-3 backdrop-blur sm:static sm:flex-row sm:border-0 sm:bg-transparent sm:p-0">
            {mutationEnabled ? (
              <button className={buttonVariants({ className: "min-h-11" })} type="submit">Kaydet ve incelemeye gonder</button>
            ) : (
              <button className={buttonVariants({ className: "min-h-11 disabled:pointer-events-none disabled:opacity-55" })} type="button" disabled>
                <Lock className="mr-2 h-4 w-4" aria-hidden />
                Gercek staging icin kapali
              </button>
            )}
            <Link href={`/admin/icerik-onay-merkezi/${detail.editorialItemId}`} className={buttonVariants({ variant: "outline", className: "min-h-11" })}>Vazgec</Link>
          </div>
        </form>
      </FormCard>

      <FormCard title="Revision gecmisi">
        <div className="grid gap-2 text-sm">
          {detail.revisions.map((revision) => (
            <div key={revision.revisionNumber} className="rounded-lg border bg-secondary/40 px-3 py-2">
              Rev. {revision.revisionNumber} / {sourceTypeLabel(revision.sourceType)} / {formatDateTime(revision.createdAt)}
            </div>
          ))}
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
    <div className="rounded-lg border bg-secondary/40 px-3 py-2 text-sm">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-foreground">{value}</dd>
    </div>
  );
}

function ErrorSummary({ code }: { code: string }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-950" role="alert">
      <div className="font-semibold">Islem tamamlanamadi</div>
      <p className="mt-1">Kod: {code}. Sayfayi yenileyip current revision/version bilgisini kontrol edin.</p>
    </div>
  );
}

function ForbiddenState() {
  return (
    <div className="rounded-lg border bg-white p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Yetkisiz erisim</h1>
      <p className="mt-2 text-sm text-muted-foreground">Bu revision ekranini goruntuleme yetkiniz yok.</p>
    </div>
  );
}

function score(value: number | null) {
  return value === null ? "Olculmemis" : String(value);
}
