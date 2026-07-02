import Link from "next/link";
import { CanonicalMode, IndexMode, SeoBlockType, SeoIssueStatus, type Prisma } from "@prisma/client";
import {
  refreshProgrammaticSeoAuditAction,
  toggleProgrammaticCityAction,
  updateSeoAuditIssueStatusAction,
  upsertCityServiceLandingAction,
  upsertProgrammaticCityAction,
  upsertSeoContentBlockAction,
  upsertServiceSeoProfileAction
} from "@/app/actions/programmatic-seo-actions";
import { requireAdminPermission } from "@/lib/auth/admin-guard";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { generateProgrammaticSeoAuditIssues, getProgrammaticLandingPage, getProgrammaticSitemapStats } from "@/lib/seo/programmatic";
import { faqJsonLd, localLegalServiceJsonLd, webPageJsonLd } from "@/lib/seo/json-ld";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDate, queryValue } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type Tab = "sehirler" | "profiller" | "landing" | "bloklar" | "audit" | "schema" | "sitemap";
type CityRow = Prisma.CityGetPayload<{ include: { _count: { select: { landings: true } } } }>;
type ServiceRow = Prisma.ServiceAreaGetPayload<{ include: { seoProfile: true } }>;
type LandingRow = Prisma.CityServiceLandingGetPayload<{ include: { city: true; serviceArea: true } }>;
type BlockRow = Prisma.SeoContentBlockGetPayload<{ include: { city: true; serviceArea: true; landing: { include: { city: true; serviceArea: true } } } }>;

const tabs: Array<{ key: Tab; label: string }> = [
  { key: "sehirler", label: "Şehirler" },
  { key: "profiller", label: "Hizmet SEO Profilleri" },
  { key: "landing", label: "Şehir + Hizmet Landing Sayfaları" },
  { key: "bloklar", label: "İçerik Blokları" },
  { key: "audit", label: "SEO Audit Sorunları" },
  { key: "schema", label: "Schema Önizleme" },
  { key: "sitemap", label: "Sitemap Önizleme" }
];

export default async function ProgrammaticSeoAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  await requireAdminPermission(canManageContent, "/admin/programatik-seo");

  await generateProgrammaticSeoAuditIssues();

  const tab = parseTab(queryValue(query, "tab"));
  const [cities, services, landings, blocks, issues, sitemapStats] = await Promise.all([
    db.city.findMany({ include: { _count: { select: { landings: true } } }, orderBy: [{ plateCode: "asc" }, { name: "asc" }] }),
    db.serviceArea.findMany({ include: { seoProfile: true }, orderBy: [{ order: "asc" }, { title: "asc" }] }),
    db.cityServiceLanding.findMany({ include: { city: true, serviceArea: true }, orderBy: [{ updatedAt: "desc" }], take: 80 }),
    db.seoContentBlock.findMany({
      include: { city: true, serviceArea: true, landing: { include: { city: true, serviceArea: true } } },
      orderBy: [{ order: "asc" }, { updatedAt: "desc" }],
      take: 120
    }),
    db.seoAuditIssue.findMany({ orderBy: [{ severity: "asc" }, { updatedAt: "desc" }], take: 120 }),
    getProgrammaticSitemapStats()
  ]);

  const editCity = cities.find((city) => city.id === queryValue(query, "editCity"));
  const selectedService = services.find((service) => service.id === queryValue(query, "service")) ?? services[0];
  const editLanding = landings.find((landing) => landing.id === queryValue(query, "editLanding"));
  const editBlock = blocks.find((block) => block.id === queryValue(query, "editBlock"));
  const previewLanding = editLanding ?? landings[0];
  const preview = previewLanding ? await getProgrammaticLandingPage(previewLanding.city.slug, previewLanding.slug) : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Programatik SEO" description="Şehir + hizmet landing mimarisi, AI SEO blokları, sitemap/noindex ve audit görünürlüğü." />
      <Feedback query={query} />

      <nav className="flex flex-wrap gap-2" aria-label="Programatik SEO sekmeleri">
        {tabs.map((item) => (
          <Link
            key={item.key}
            href={`/admin/programatik-seo?tab=${item.key}`}
            className={buttonVariants({ variant: item.key === tab ? "default" : "outline", size: "sm" })}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {tab === "sehirler" ? <CitiesTab cities={cities} editCity={editCity} /> : null}
      {tab === "profiller" ? <ProfilesTab services={services} selectedService={selectedService} /> : null}
      {tab === "landing" ? <LandingTab cities={cities} services={services} landings={landings} editLanding={editLanding} preview={preview} /> : null}
      {tab === "bloklar" ? <BlocksTab cities={cities} services={services} landings={landings} blocks={blocks} editBlock={editBlock} /> : null}
      {tab === "audit" ? <AuditTab issues={issues} /> : null}
      {tab === "schema" ? <SchemaTab preview={preview} landings={landings} /> : null}
      {tab === "sitemap" ? <SitemapTab stats={sitemapStats} landings={landings} /> : null}
    </div>
  );
}

function CitiesTab({ cities, editCity }: { cities: CityRow[]; editCity?: CityRow }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
      <FormCard title={editCity ? "Şehri düzenle" : "Yeni şehir"} description="81 il seed ile gelir; ek yerel bağlam buradan yönetilir.">
        <form action={upsertProgrammaticCityAction} className="grid gap-4">
          {editCity ? <input type="hidden" name="id" value={editCity.id} /> : null}
          <input type="hidden" name="returnPath" value={editCity ? `/admin/programatik-seo?tab=sehirler&editCity=${editCity.id}` : "/admin/programatik-seo?tab=sehirler"} />
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Şehir"><Input name="name" defaultValue={editCity?.name ?? ""} required /></Field>
            <Field label="Slug"><Input name="slug" defaultValue={editCity?.slug ?? ""} placeholder="Boşsa otomatik" /></Field>
            <Field label="Plaka"><Input name="plateCode" defaultValue={editCity?.plateCode ?? ""} /></Field>
          </div>
          <div className="grid gap-4 md:grid-cols-[1fr_auto]">
            <Field label="Bölge"><Input name="region" defaultValue={editCity?.region ?? ""} /></Field>
            <CheckboxField name="isActive" label="Aktif" defaultChecked={editCity?.isActive ?? true} />
          </div>
          <Field label="SEO title template"><Input name="seoTitleTemplate" defaultValue={editCity?.seoTitleTemplate ?? "{city} {service} | Hukuki Bilgilendirme"} /></Field>
          <Field label="SEO description template"><Textarea name="seoDescriptionTemplate" defaultValue={editCity?.seoDescriptionTemplate ?? ""} /></Field>
          <Field label="Intro template"><Textarea name="introTemplate" defaultValue={editCity?.introTemplate ?? ""} /></Field>
          <Field label="Local context"><Textarea name="localContext" defaultValue={editCity?.localContext ?? ""} /></Field>
          <SubmitButton>{editCity ? "Şehri güncelle" : "Şehir ekle"}</SubmitButton>
        </form>
      </FormCard>

      <FormCard title="Şehirler" description={`${cities.length} şehir listeleniyor.`}>
        <ResponsiveTable>
          <thead><tr><Th>Şehir</Th><Th>Bölge</Th><Th>Landing</Th><Th>Durum</Th><Th>İşlem</Th></tr></thead>
          <tbody>
            {cities.map((city) => (
              <tr key={city.id}>
                <Td><div className="font-medium">{city.plateCode} {city.name}</div><div className="text-xs text-muted-foreground">{city.slug}</div></Td>
                <Td>{city.region ?? "-"}</Td>
                <Td>{city._count.landings}</Td>
                <Td><StatusPill tone={city.isActive ? "default" : "muted"}>{city.isActive ? "Aktif" : "Pasif"}</StatusPill></Td>
                <Td>
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/admin/programatik-seo?tab=sehirler&editCity=${city.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                    <form action={toggleProgrammaticCityAction}><input type="hidden" name="id" value={city.id} /><button className={buttonVariants({ variant: "outline", size: "sm" })}>Aktif/Pasif</button></form>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function ProfilesTab({ services, selectedService }: { services: ServiceRow[]; selectedService?: ServiceRow }) {
  const profile = selectedService?.seoProfile;
  return (
    <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
      <FormCard title="Hizmet seç" description="Her ServiceArea için bir SEO profili yönetilir.">
        <div className="grid gap-2">
          {services.slice(0, 80).map((service) => (
            <Link key={service.id} href={`/admin/programatik-seo?tab=profiller&service=${service.id}`} className={buttonVariants({ variant: selectedService?.id === service.id ? "default" : "outline", size: "sm", className: "justify-start" })}>
              {service.title}
            </Link>
          ))}
        </div>
      </FormCard>

      <FormCard title={selectedService ? `${selectedService.title} SEO profili` : "SEO profili"} description="Search intent, schema ve index/canonical varsayılanları.">
        {selectedService ? (
          <form action={upsertServiceSeoProfileAction} className="grid gap-4">
            {profile ? <input type="hidden" name="id" value={profile.id} /> : null}
            <input type="hidden" name="serviceAreaId" value={selectedService.id} />
            <input type="hidden" name="returnPath" value={`/admin/programatik-seo?tab=profiller&service=${selectedService.id}`} />
            <Field label="Primary keyword"><Input name="primaryKeyword" defaultValue={profile?.primaryKeyword ?? selectedService.title.toLocaleLowerCase("tr-TR")} required /></Field>
            <Field label="Search intent"><Textarea name="searchIntent" defaultValue={profile?.searchIntent ?? `${selectedService.title} süreci, gerekli belgeler ve süre riski`} required /></Field>
            <Field label="Secondary keywords"><Textarea name="secondaryKeywordsText" defaultValue={asLines(profile?.secondaryKeywords)} /></Field>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Content depth"><Input name="contentDepth" type="number" min="0" max="100" defaultValue={profile?.contentDepth ?? 70} /></Field>
              <Field label="Canonical mode"><EnumSelect name="canonicalMode" values={Object.values(CanonicalMode)} defaultValue={profile?.canonicalMode ?? CanonicalMode.SELF} /></Field>
              <Field label="Index mode"><EnumSelect name="indexMode" values={Object.values(IndexMode)} defaultValue={profile?.indexMode ?? IndexMode.INDEX} /></Field>
            </div>
            <Field label="AI summary"><Textarea name="aiSummary" defaultValue={profile?.aiSummary ?? ""} /></Field>
            <Field label="Required sections"><Textarea name="requiredSectionsText" defaultValue={asLines(profile?.requiredSections) || "summary\nprocess\ndocuments\nfaq\ndeadlines\ncosts\nexamples\naiAnswer"} /></Field>
            <Field label="Schema types"><Textarea name="schemaTypesText" defaultValue={asLines(profile?.schemaTypes) || "BreadcrumbList\nFAQPage\nLegalService\nWebPage"} /></Field>
            <SubmitButton>SEO profilini kaydet</SubmitButton>
          </form>
        ) : <p className="text-sm text-muted-foreground">Hizmet bulunamadı.</p>}
      </FormCard>
    </div>
  );
}

function LandingTab({ cities, services, landings, editLanding, preview }: { cities: CityRow[]; services: ServiceRow[]; landings: LandingRow[]; editLanding?: LandingRow; preview: Awaited<ReturnType<typeof getProgrammaticLandingPage>> }) {
  return (
    <div className="space-y-6">
      <FormCard title={editLanding ? "Landing düzenle" : "Yeni landing"} description="Custom içerik arttıkça contentScore ve uniquenessScore yükselir.">
        <form action={upsertCityServiceLandingAction} className="grid gap-4">
          {editLanding ? <input type="hidden" name="id" value={editLanding.id} /> : null}
          <input type="hidden" name="returnPath" value={editLanding ? `/admin/programatik-seo?tab=landing&editLanding=${editLanding.id}` : "/admin/programatik-seo?tab=landing"} />
          <div className="grid gap-4 md:grid-cols-4">
            <Field label="Şehir"><RelationSelect name="cityId" items={cities} labelKey="name" defaultValue={editLanding?.cityId} /></Field>
            <Field label="Hizmet"><RelationSelect name="serviceAreaId" items={services} labelKey="title" defaultValue={editLanding?.serviceAreaId} /></Field>
            <Field label="Slug"><Input name="slug" defaultValue={editLanding?.slug ?? ""} required /></Field>
            <Field label="Index mode"><EnumSelect name="indexMode" values={Object.values(IndexMode)} defaultValue={editLanding?.indexMode ?? IndexMode.INDEX} /></Field>
          </div>
          <div className="grid gap-4 md:grid-cols-[1fr_auto]">
            <Field label="Canonical URL"><Input name="canonicalUrl" defaultValue={editLanding?.canonicalUrl ?? ""} placeholder="/rize/tapu-iptal-ve-tescil-davasi" /></Field>
            <CheckboxField name="isActive" label="Aktif" defaultChecked={editLanding?.isActive ?? true} />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Custom title"><Input name="customTitle" defaultValue={editLanding?.customTitle ?? ""} /></Field>
            <Field label="Custom description"><Input name="customDescription" defaultValue={editLanding?.customDescription ?? ""} /></Field>
          </div>
          <Field label="Custom intro"><Textarea name="customIntro" defaultValue={editLanding?.customIntro ?? ""} /></Field>
          <Field label="Local examples"><Textarea name="localExamplesText" defaultValue={asLines(editLanding?.localExamples)} placeholder="Her satır bir örnek senaryo" /></Field>
          <Field label="Local FAQ"><Textarea name="localFaqText" defaultValue={asFaqLines(editLanding?.localFaq)} placeholder="Soru | Cevap" /></Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Local process notes"><Textarea name="localProcessNotes" defaultValue={editLanding?.localProcessNotes ?? ""} /></Field>
            <Field label="Local document notes"><Textarea name="localDocumentNotes" defaultValue={editLanding?.localDocumentNotes ?? ""} /></Field>
          </div>
          <Field label="AI answer block"><Textarea name="aiAnswerBlock" defaultValue={editLanding?.aiAnswerBlock ?? ""} /></Field>
          <SubmitButton>Landing kaydet</SubmitButton>
        </form>
      </FormCard>

      {preview ? (
        <FormCard title="İç link önizleme" description={`${preview.title} için otomatik bağlantılar.`}>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {preview.internalLinks.map((link) => (
              <Link key={link.href} href={link.href} className="rounded-md border bg-white p-3 text-sm hover:border-bronze-500">
                <span className="font-medium">{link.title}</span>
                <span className="mt-1 block text-muted-foreground">{link.description}</span>
              </Link>
            ))}
          </div>
        </FormCard>
      ) : null}

      <FormCard title="Landing kayıtları" description={`${landings.length} kayıt listeleniyor.`}>
        <ResponsiveTable>
          <thead><tr><Th>URL</Th><Th>Skor</Th><Th>Canonical</Th><Th>Durum</Th><Th>İşlem</Th></tr></thead>
          <tbody>
            {landings.length ? landings.map((landing) => (
              <tr key={landing.id}>
                <Td><Link href={`/${landing.city.slug}/${landing.slug}`} className="font-medium text-primary underline">/{landing.city.slug}/{landing.slug}</Link><div className="text-xs text-muted-foreground">{landing.serviceArea.title}</div></Td>
                <Td>{landing.contentScore}/100 içerik<br />{landing.uniquenessScore}/100 özgünlük</Td>
                <Td>{landing.canonicalUrl ?? "-"}</Td>
                <Td><StatusPill tone={landing.indexMode === "INDEX" && landing.isActive ? "default" : "warning"}>{landing.isActive ? landing.indexMode : "PASİF"}</StatusPill></Td>
                <Td><Link href={`/admin/programatik-seo?tab=landing&editLanding=${landing.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link></Td>
              </tr>
            )) : <EmptyRow colSpan={5} />}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function BlocksTab({ cities, services, landings, blocks, editBlock }: { cities: CityRow[]; services: ServiceRow[]; landings: LandingRow[]; blocks: BlockRow[]; editBlock?: BlockRow }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
      <FormCard title={editBlock ? "Blok düzenle" : "Yeni içerik bloğu"} description="Bloklar landing, şehir veya hizmet düzeyine bağlanabilir.">
        <form action={upsertSeoContentBlockAction} className="grid gap-4">
          {editBlock ? <input type="hidden" name="id" value={editBlock.id} /> : null}
          <input type="hidden" name="returnPath" value={editBlock ? `/admin/programatik-seo?tab=bloklar&editBlock=${editBlock.id}` : "/admin/programatik-seo?tab=bloklar"} />
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Tür"><EnumSelect name="type" values={Object.values(SeoBlockType)} defaultValue={editBlock?.type ?? SeoBlockType.SUMMARY} /></Field>
            <Field label="Sıra"><Input name="order" type="number" min="0" defaultValue={editBlock?.order ?? 0} /></Field>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Hizmet"><RelationSelect name="serviceAreaId" items={services} labelKey="title" defaultValue={editBlock?.serviceAreaId ?? ""} optional /></Field>
            <Field label="Şehir"><RelationSelect name="cityId" items={cities} labelKey="name" defaultValue={editBlock?.cityId ?? ""} optional /></Field>
            <Field label="Landing"><LandingSelect landings={landings} defaultValue={editBlock?.landingId ?? ""} optional /></Field>
          </div>
          <Field label="Başlık"><Input name="title" defaultValue={editBlock?.title ?? ""} required /></Field>
          <Field label="İçerik"><Textarea name="content" defaultValue={editBlock?.content ?? ""} required /></Field>
          <CheckboxField name="isActive" label="Aktif" defaultChecked={editBlock?.isActive ?? true} />
          <SubmitButton>Bloğu kaydet</SubmitButton>
        </form>
      </FormCard>
      <FormCard title="İçerik blokları" description={`${blocks.length} blok listeleniyor.`}>
        <ResponsiveTable>
          <thead><tr><Th>Blok</Th><Th>Bağlantı</Th><Th>Durum</Th><Th>İşlem</Th></tr></thead>
          <tbody>
            {blocks.length ? blocks.map((block) => (
              <tr key={block.id}>
                <Td><div className="font-medium">{block.title}</div><div className="text-xs text-muted-foreground">{block.type} / sıra {block.order}</div></Td>
                <Td>{block.landing ? `/${block.landing.city.slug}/${block.landing.slug}` : block.city?.name ?? block.serviceArea?.title ?? "-"}</Td>
                <Td><StatusPill tone={block.isActive ? "default" : "muted"}>{block.isActive ? "Aktif" : "Pasif"}</StatusPill></Td>
                <Td><Link href={`/admin/programatik-seo?tab=bloklar&editBlock=${block.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link></Td>
              </tr>
            )) : <EmptyRow colSpan={4} />}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function AuditTab({ issues }: { issues: Array<{ id: string; path: string; issueType: string; severity: string; message: string; status: string; updatedAt: Date }> }) {
  return (
    <div className="space-y-6">
      <form action={refreshProgrammaticSeoAuditAction}>
        <button className={buttonVariants({ variant: "outline" })}>Audit sorunlarını yenile</button>
      </form>
      <FormCard title="SEO audit sorunları" description={`${issues.length} sorun listeleniyor.`}>
        <ResponsiveTable>
          <thead><tr><Th>Path</Th><Th>Seviye</Th><Th>Sorun</Th><Th>Durum</Th><Th>İşlem</Th></tr></thead>
          <tbody>
            {issues.length ? issues.map((issue) => (
              <tr key={issue.id}>
                <Td><Link href={issue.path.startsWith("/") && !issue.path.includes("*") ? issue.path : "/admin/programatik-seo"} className="font-medium text-primary underline">{issue.path}</Link><div className="text-xs text-muted-foreground">{formatDate(issue.updatedAt)}</div></Td>
                <Td><StatusPill tone={issue.severity === "CRITICAL" || issue.severity === "HIGH" ? "danger" : issue.severity === "MEDIUM" ? "warning" : "muted"}>{issue.severity}</StatusPill></Td>
                <Td><div className="font-medium">{issue.issueType}</div><div className="text-muted-foreground">{issue.message}</div></Td>
                <Td>{issue.status}</Td>
                <Td>
                  <form action={updateSeoAuditIssueStatusAction} className="flex gap-2">
                    <input type="hidden" name="id" value={issue.id} />
                    <Select name="status" defaultValue={issue.status}>
                      {Object.values(SeoIssueStatus).map((status) => <option key={status} value={status}>{status}</option>)}
                    </Select>
                    <button className={buttonVariants({ variant: "outline", size: "sm" })}>Kaydet</button>
                  </form>
                </Td>
              </tr>
            )) : <EmptyRow colSpan={5} />}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function SchemaTab({ preview, landings }: { preview: Awaited<ReturnType<typeof getProgrammaticLandingPage>>; landings: LandingRow[] }) {
  const schema = preview ? {
    webPage: webPageJsonLd({ title: preview.title, description: preview.description, path: preview.canonicalPath }),
    legalService: localLegalServiceJsonLd({ cityName: preview.city.name, serviceTitle: preview.intentTitle, description: preview.description, path: preview.canonicalPath, faq: preview.faq }),
    faq: preview.faq.length ? faqJsonLd(preview.faq) : null
  } : null;
  return (
    <FormCard title="Schema önizleme" description="Programmatic landing için WebPage, LegalService ve FAQPage JSON-LD çıktısı.">
      {preview && schema ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {landings.map((landing) => <Link key={landing.id} href={`/admin/programatik-seo?tab=schema&editLanding=${landing.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>{landing.city.name} / {landing.serviceArea.title}</Link>)}
          </div>
          <pre className="max-h-[620px] overflow-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-50">{JSON.stringify(schema, null, 2)}</pre>
        </div>
      ) : <p className="text-sm text-muted-foreground">Önizleme için landing kaydı bulunamadı.</p>}
    </FormCard>
  );
}

function SitemapTab({ stats, landings }: { stats: Awaited<ReturnType<typeof getProgrammaticSitemapStats>>; landings: LandingRow[] }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        <Metric title="Indexlenecek URL" value={stats.indexableCount} />
        <Metric title="Noindex aday" value={stats.noindexCount} />
        <Metric title="Thin çıkarılan" value={stats.thinExcludedCount} />
        <Metric title="Parent canonical" value={stats.parentCanonicalCount} />
      </div>
      <FormCard title="Sitemap önizleme" description={`Toplam aday kombinasyon: ${stats.totalCandidateCount}. Sitemap yalnızca indexlenebilir kayıtları alır.`}>
        <ResponsiveTable>
          <thead><tr><Th>URL</Th><Th>Skor</Th><Th>Index</Th><Th>Canonical</Th></tr></thead>
          <tbody>
            {landings.length ? landings.map((landing) => (
              <tr key={landing.id}>
                <Td>/{landing.city.slug}/{landing.slug}</Td>
                <Td>{landing.contentScore} / {landing.uniquenessScore}</Td>
                <Td>{landing.indexMode}</Td>
                <Td>{landing.canonicalUrl ?? "self/otomatik"}</Td>
              </tr>
            )) : <EmptyRow colSpan={4} />}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function Metric({ title, value }: { title: string; value: number }) {
  return <div className="rounded-lg border bg-white p-4"><p className="text-sm text-muted-foreground">{title}</p><p className="mt-2 text-2xl font-semibold">{value}</p></div>;
}

function EnumSelect({ name, values, defaultValue }: { name: string; values: string[]; defaultValue: string }) {
  return <Select name={name} defaultValue={defaultValue}>{values.map((value) => <option key={value} value={value}>{value}</option>)}</Select>;
}

function RelationSelect<T extends { id: string } & Record<string, unknown>>({ name, items, labelKey, defaultValue, optional }: { name: string; items: T[]; labelKey: keyof T; defaultValue?: string | null; optional?: boolean }) {
  return (
    <Select name={name} defaultValue={defaultValue ?? ""} required={!optional}>
      {optional ? <option value="">Yok</option> : <option value="">Seçiniz</option>}
      {items.map((item) => <option key={item.id} value={item.id}>{String(item[labelKey])}</option>)}
    </Select>
  );
}

function LandingSelect({ landings, defaultValue, optional }: { landings: LandingRow[]; defaultValue?: string | null; optional?: boolean }) {
  return (
    <Select name="landingId" defaultValue={defaultValue ?? ""} required={!optional}>
      {optional ? <option value="">Yok</option> : <option value="">Seçiniz</option>}
      {landings.map((landing) => <option key={landing.id} value={landing.id}>{landing.city.name} / {landing.serviceArea.title}</option>)}
    </Select>
  );
}

function parseTab(value: string): Tab {
  return tabs.some((tab) => tab.key === value) ? value as Tab : "sehirler";
}

function asLines(value: unknown) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string").join("\n") : "";
}

function asFaqLines(value: unknown) {
  if (!Array.isArray(value)) return "";
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const record = item as Record<string, unknown>;
      return typeof record.question === "string" && typeof record.answer === "string" ? `${record.question} | ${record.answer}` : "";
    })
    .filter(Boolean)
    .join("\n");
}
