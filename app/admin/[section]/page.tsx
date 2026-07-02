import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Prisma, type Article, type FAQ, type GlossaryTerm, type SeoMeta, type ServiceArea, type SiteSetting } from "@prisma/client";
import { Edit3, EyeOff, Filter, Save, Trash2 } from "lucide-react";
import {
  archiveArticleAction,
  archiveFaqAction,
  archiveGlossaryTermAction,
  archiveServiceAreaAction,
  createArticleAction,
  createFaqAction,
  createGlossaryTermAction,
  createSeoMetaAction,
  createServiceAreaAction,
  deleteSeoMetaAction,
  deleteSiteSettingAction,
  updateArticleAction,
  updateFaqAction,
  updateGlossaryTermAction,
  updateSeoMetaAction,
  updateServiceAreaAction,
  upsertSiteSettingAction
} from "@/app/actions/content-admin-actions";
import { requireAdminPermission } from "@/lib/auth/admin-guard";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { adminNavigation } from "@/config/navigation";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type SearchQuery = Record<string, string | string[] | undefined>;
type PageProps = {
  params: Promise<{ section: string }>;
  searchParams?: Promise<SearchQuery>;
};
type Action = (formData: FormData) => void | Promise<void>;
type AuditLogWithActor = Prisma.AuditLogGetPayload<{
  include: { actor: { select: { name: true; email: true } } };
}>;
type JsonFaq = { question: string; answer: string };

const reserved = new Set(["leads", "randevular"]);
const managedSections = new Set(["hizmet-alanlari", "makaleler", "sss", "hukuk-sozlugu", "site-ayarlari", "seo", "loglar"]);

const siteSettingPresets = [
  { key: "site-name", label: "Site adı", group: "site", type: "text" },
  { key: "lawyer-name", label: "Avukat adı", group: "site", type: "text" },
  { key: "phone", label: "Telefon", group: "contact", type: "text" },
  { key: "email", label: "E-posta", group: "contact", type: "text" },
  { key: "address", label: "Adres", group: "contact", type: "textarea" },
  { key: "bar-association", label: "Baro bilgisi", group: "site", type: "text" },
  { key: "hero-title", label: "Hero başlığı", group: "homepage", type: "text" },
  { key: "hero-description", label: "Hero açıklaması", group: "homepage", type: "textarea" },
  { key: "ai-disclaimer", label: "AI uyarı metni", group: "legal", type: "textarea" },
  { key: "appointment-enabled", label: "Randevu aktif/pasif", group: "appointments", type: "boolean" }
] as const;

export default async function AdminSectionPage({ params, searchParams }: PageProps) {
  const { section } = await params;
  const query = (await searchParams) ?? {};
  if (reserved.has(section)) notFound();

  const item = adminNavigation.find((navItem) => navItem.href === `/admin/${section}`);
  if (!item) notFound();

  if (managedSections.has(section)) {
    await requireContentAccess(`/admin/${section}`);
  }

  if (section === "hizmet-alanlari") return <ServiceAreasAdmin query={query} title={item.title} />;
  if (section === "makaleler") return <ArticlesAdmin query={query} title={item.title} />;
  if (section === "sss") return <FaqAdmin query={query} title={item.title} />;
  if (section === "hukuk-sozlugu") return <GlossaryAdmin query={query} title={item.title} />;
  if (section === "site-ayarlari") return <SiteSettingsAdmin query={query} title={item.title} />;
  if (section === "seo") return <SeoAdmin query={query} title={item.title} />;
  if (section === "loglar") return <LogsAdmin query={query} title={item.title} />;

  return (
    <div className="space-y-6">
      <PageHeader title={item.title} description="Bu modül mevcut panel yapısı içinde korunuyor." />
      <Card>
        <CardHeader>
          <CardTitle>Yönetim alanı</CardTitle>
          <CardDescription>Bu bölüm için kapsamlı CRUD ekranı daha sonra genişletilebilir.</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

async function requireContentAccess(nextPath: string) {
  await requireAdminPermission(canManageContent, nextPath);
}

async function ServiceAreasAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const items = await db.serviceArea.findMany({ orderBy: [{ order: "asc" }, { title: "asc" }] });
  const editId = queryValue(query, "edit");
  const editing = items.find((item) => item.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="Hizmet alanı içerikleri, SEO bilgileri ve hizmet içi açıklamalar." />
      <Feedback query={query} />
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{editing ? "Hizmet alanını düzenle" : "Yeni hizmet alanı"}</CardTitle>
            <CardDescription>FAQ satırlarını soru ve cevap arasında | karakteriyle ayırın.</CardDescription>
          </div>
          {editing ? (
            <Link href="/admin/hizmet-alanlari" className={buttonVariants({ variant: "outline" })}>
              Yeni kayıt
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          <ServiceAreaForm action={editing ? updateServiceAreaAction : createServiceAreaAction} item={editing} submitLabel={editing ? "Hizmeti güncelle" : "Hizmet ekle"} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kayıtlar</CardTitle>
          <CardDescription>{items.length} hizmet alanı listeleniyor.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Başlık</Th>
                <Th>Slug</Th>
                <Th>Durum</Th>
                <Th>Sıra</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <Td>
                    <div className="font-medium">{item.title}</div>
                    <div className="max-w-xl truncate text-xs text-muted-foreground">{item.shortDescription}</div>
                  </Td>
                  <Td>{item.slug}</Td>
                  <Td>
                    <PublishBadge isPublished={item.isPublished} />
                  </Td>
                  <Td>{item.order}</Td>
                  <Td>
                    <RowActions editHref={`/admin/hizmet-alanlari?edit=${item.id}`} archiveAction={archiveServiceAreaAction} id={item.id} archiveLabel="Pasife al" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </CardContent>
      </Card>
    </div>
  );
}

function ServiceAreaForm({ item, action, submitLabel }: { item?: ServiceArea; action: Action; submitLabel: string }) {
  return (
    <form action={action} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug} required pattern="[a-z0-9-]+" />
        </Field>
      </div>
      <Field label="Kısa açıklama">
        <Textarea name="shortDescription" defaultValue={item?.shortDescription} required />
      </Field>
      <Field label="Uzun açıklama">
        <Textarea name="longDescription" defaultValue={item?.longDescription} required className="min-h-44" />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="SEO başlığı">
          <Input name="seoTitle" defaultValue={item?.seoTitle} required />
        </Field>
        <Field label="SEO açıklaması">
          <Textarea name="seoDescription" defaultValue={item?.seoDescription} required />
        </Field>
      </div>
      <Field label="FAQ">
        <Textarea name="faqText" defaultValue={joinFaqLines(item?.faq)} placeholder="Soru | Cevap" />
      </Field>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Gerekli belgeler">
          <Textarea name="requiredDocumentsText" defaultValue={joinLines(item?.requiredDocuments)} />
        </Field>
        <Field label="Süreç adımları">
          <Textarea name="processStepsText" defaultValue={joinLines(item?.processSteps)} />
        </Field>
        <Field label="İlgili hizmetler">
          <Textarea name="relatedServicesText" defaultValue={joinLines(item?.relatedServices)} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Sıra">
          <Input name="order" type="number" min={0} defaultValue={item?.order ?? 0} />
        </Field>
        <CheckboxField name="cityTargetingEnabled" label="Şehir hedefleme aktif" defaultChecked={item?.cityTargetingEnabled ?? false} />
        <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? true} />
      </div>
      <FormSubmit label={submitLabel} icon={<Save className="h-4 w-4" aria-hidden />} />
    </form>
  );
}

async function ArticlesAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const items = await db.article.findMany({ orderBy: [{ createdAt: "desc" }] });
  const editId = queryValue(query, "edit");
  const editing = items.find((item) => item.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="Makale içerikleri, kategori ve SEO yönetimi." />
      <Feedback query={query} />
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{editing ? "Makaleyi düzenle" : "Yeni makale"}</CardTitle>
            <CardDescription>Yayın tarihi boş bırakılırsa makale taslak olarak kalabilir.</CardDescription>
          </div>
          {editing ? (
            <Link href="/admin/makaleler" className={buttonVariants({ variant: "outline" })}>
              Yeni kayıt
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          <ArticleForm action={editing ? updateArticleAction : createArticleAction} item={editing} submitLabel={editing ? "Makaleyi güncelle" : "Makale ekle"} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kayıtlar</CardTitle>
          <CardDescription>{items.length} makale listeleniyor.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Başlık</Th>
                <Th>Kategori</Th>
                <Th>Durum</Th>
                <Th>Yayın tarihi</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <Td>
                    <div className="font-medium">{item.title}</div>
                    <div className="max-w-xl truncate text-xs text-muted-foreground">{item.excerpt}</div>
                  </Td>
                  <Td>{item.category}</Td>
                  <Td>
                    <PublishBadge isPublished={item.isPublished} />
                  </Td>
                  <Td>{formatDate(item.publishedAt)}</Td>
                  <Td>
                    <RowActions editHref={`/admin/makaleler?edit=${item.id}`} archiveAction={archiveArticleAction} id={item.id} archiveLabel="Pasife al" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </CardContent>
      </Card>
    </div>
  );
}

function ArticleForm({ item, action, submitLabel }: { item?: Article; action: Action; submitLabel: string }) {
  return (
    <form action={action} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug} required pattern="[a-z0-9-]+" />
        </Field>
      </div>
      <Field label="Özet">
        <Textarea name="excerpt" defaultValue={item?.excerpt} required />
      </Field>
      <Field label="İçerik">
        <Textarea name="content" defaultValue={item?.content} required className="min-h-56" />
      </Field>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kategori">
          <Input name="category" defaultValue={item?.category} required />
        </Field>
        <Field label="Yayın tarihi">
          <Input name="publishedAt" type="date" defaultValue={dateInputValue(item?.publishedAt)} />
        </Field>
        <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? false} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="SEO başlığı">
          <Input name="seoTitle" defaultValue={item?.seoTitle ?? ""} />
        </Field>
        <Field label="SEO açıklaması">
          <Textarea name="seoDescription" defaultValue={item?.seoDescription ?? ""} />
        </Field>
      </div>
      <FormSubmit label={submitLabel} icon={<Save className="h-4 w-4" aria-hidden />} />
    </form>
  );
}

async function FaqAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const items = await db.fAQ.findMany({ orderBy: [{ order: "asc" }, { question: "asc" }] });
  const editId = queryValue(query, "edit");
  const editing = items.find((item) => item.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="Sık sorulan sorular ve kategori sıralaması." />
      <Feedback query={query} />
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{editing ? "SSS düzenle" : "Yeni SSS"}</CardTitle>
            <CardDescription>Sorular public SSS sayfasında kategori ve sıra bilgisine göre görünür.</CardDescription>
          </div>
          {editing ? (
            <Link href="/admin/sss" className={buttonVariants({ variant: "outline" })}>
              Yeni kayıt
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          <FaqForm action={editing ? updateFaqAction : createFaqAction} item={editing} submitLabel={editing ? "SSS güncelle" : "SSS ekle"} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kayıtlar</CardTitle>
          <CardDescription>{items.length} SSS listeleniyor.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Soru</Th>
                <Th>Kategori</Th>
                <Th>Sıra</Th>
                <Th>Durum</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <Td>
                    <div className="font-medium">{item.question}</div>
                    <div className="max-w-xl truncate text-xs text-muted-foreground">{item.answer}</div>
                  </Td>
                  <Td>{item.category}</Td>
                  <Td>{item.order}</Td>
                  <Td>
                    <PublishBadge isPublished={item.isPublished} />
                  </Td>
                  <Td>
                    <RowActions editHref={`/admin/sss?edit=${item.id}`} archiveAction={archiveFaqAction} id={item.id} archiveLabel="Pasife al" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </CardContent>
      </Card>
    </div>
  );
}

function FaqForm({ item, action, submitLabel }: { item?: FAQ; action: Action; submitLabel: string }) {
  return (
    <form action={action} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <Field label="Soru">
        <Input name="question" defaultValue={item?.question} required />
      </Field>
      <Field label="Cevap">
        <Textarea name="answer" defaultValue={item?.answer} required />
      </Field>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kategori">
          <Input name="category" defaultValue={item?.category} required />
        </Field>
        <Field label="Sıra">
          <Input name="order" type="number" min={0} defaultValue={item?.order ?? 0} />
        </Field>
        <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? true} />
      </div>
      <FormSubmit label={submitLabel} icon={<Save className="h-4 w-4" aria-hidden />} />
    </form>
  );
}

async function GlossaryAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const items = await db.glossaryTerm.findMany({ orderBy: [{ term: "asc" }] });
  const editId = queryValue(query, "edit");
  const editing = items.find((item) => item.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="Hukuk sözlüğü terimleri, kısa tanım ve detay içerikleri." />
      <Feedback query={query} />
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{editing ? "Terimi düzenle" : "Yeni terim"}</CardTitle>
            <CardDescription>Kısa tanım kartlarda, detay içerik terim sayfasında kullanılır.</CardDescription>
          </div>
          {editing ? (
            <Link href="/admin/hukuk-sozlugu" className={buttonVariants({ variant: "outline" })}>
              Yeni kayıt
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          <GlossaryForm action={editing ? updateGlossaryTermAction : createGlossaryTermAction} item={editing} submitLabel={editing ? "Terimi güncelle" : "Terim ekle"} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kayıtlar</CardTitle>
          <CardDescription>{items.length} terim listeleniyor.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Terim</Th>
                <Th>Slug</Th>
                <Th>Durum</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <Td>
                    <div className="font-medium">{item.term}</div>
                    <div className="max-w-xl truncate text-xs text-muted-foreground">{item.definition}</div>
                  </Td>
                  <Td>{item.slug}</Td>
                  <Td>
                    <PublishBadge isPublished={item.isPublished} />
                  </Td>
                  <Td>
                    <RowActions editHref={`/admin/hukuk-sozlugu?edit=${item.id}`} archiveAction={archiveGlossaryTermAction} id={item.id} archiveLabel="Pasife al" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </CardContent>
      </Card>
    </div>
  );
}

function GlossaryForm({ item, action, submitLabel }: { item?: GlossaryTerm; action: Action; submitLabel: string }) {
  return (
    <form action={action} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Terim">
          <Input name="term" defaultValue={item?.term} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug} required pattern="[a-z0-9-]+" />
        </Field>
      </div>
      <Field label="Kısa tanım">
        <Textarea name="definition" defaultValue={item?.definition} required />
      </Field>
      <Field label="Detay içerik">
        <Textarea name="content" defaultValue={item?.content ?? ""} className="min-h-44" />
      </Field>
      <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? true} />
      <FormSubmit label={submitLabel} icon={<Save className="h-4 w-4" aria-hidden />} />
    </form>
  );
}

async function SiteSettingsAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const settings = await db.siteSetting.findMany({ orderBy: [{ group: "asc" }, { key: "asc" }] });
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const customSettings = settings.filter((setting) => !siteSettingPresets.some((preset) => preset.key === setting.key));

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="Site genelinde kullanılan key/value ayarları." />
      <Feedback query={query} />
      <Card>
        <CardHeader>
          <CardTitle>Temel ayarlar</CardTitle>
          <CardDescription>Zorunlu site ayarları tek tek düzenlenebilir.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {siteSettingPresets.map((preset) => (
            <SettingForm key={preset.key} preset={preset} item={byKey.get(preset.key)} />
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Yeni özel ayar</CardTitle>
          <CardDescription>Ek key/value ayarları ekleyebilirsiniz.</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Özel ayarlar</CardTitle>
          <CardDescription>{customSettings.length} özel ayar listeleniyor.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {customSettings.length ? (
            customSettings.map((setting) => (
              <div key={setting.id} className="rounded-md border p-4">
                <SettingForm item={setting} />
                <form action={deleteSiteSettingAction} className="mt-3">
                  <input type="hidden" name="id" value={setting.id} />
                  <Button type="submit" variant="outline" size="sm">
                    <Trash2 className="h-4 w-4" aria-hidden />
                    Sil
                  </Button>
                </form>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">Özel ayar yok.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SettingForm({
  preset,
  item
}: {
  preset?: (typeof siteSettingPresets)[number];
  item?: SiteSetting;
}) {
  const value = settingDisplayValue(item);
  const type = preset?.type ?? settingDisplayType(item);
  const keyValue = preset?.key ?? item?.key ?? "";
  const label = preset?.label ?? settingDisplayLabel(item);
  const group = preset?.group ?? item?.group ?? "site";

  return (
    <form action={upsertSiteSettingAction} className="grid gap-3 rounded-md border p-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
      <Field label="Key">
        <Input name="key" defaultValue={keyValue} readOnly={Boolean(preset)} required pattern="[a-z0-9-]+" />
      </Field>
      <Field label="Etiket">
        <Input name="label" defaultValue={label} required />
      </Field>
      <Field label="Grup">
        <Input name="group" defaultValue={group} required />
      </Field>
      <Field label="Tip">
        <Select name="type" defaultValue={type}>
          <option value="text">Metin</option>
          <option value="textarea">Uzun metin</option>
          <option value="boolean">Açık/kapalı</option>
        </Select>
      </Field>
      <div className="md:col-span-3">
        {type === "textarea" ? (
          <Field label="Değer">
            <Textarea name="value" defaultValue={value} />
          </Field>
        ) : type === "boolean" ? (
          <Field label="Değer">
            <Select name="value" defaultValue={value === "true" ? "true" : "false"}>
              <option value="true">Aktif</option>
              <option value="false">Pasif</option>
            </Select>
          </Field>
        ) : (
          <Field label="Değer">
            <Input name="value" defaultValue={value} />
          </Field>
        )}
      </div>
      <Button type="submit">
        <Save className="h-4 w-4" aria-hidden />
        Kaydet
      </Button>
    </form>
  );
}

async function SeoAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const items = await db.seoMeta.findMany({ orderBy: [{ path: "asc" }] });
  const editId = queryValue(query, "edit");
  const editing = items.find((item) => item.id === editId);

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="Sayfa bazlı SEO ve Open Graph meta yönetimi." />
      <Feedback query={query} />
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{editing ? "SEO kaydını düzenle" : "Yeni SEO kaydı"}</CardTitle>
            <CardDescription>Path alanı / ile başlamalıdır.</CardDescription>
          </div>
          {editing ? (
            <Link href="/admin/seo" className={buttonVariants({ variant: "outline" })}>
              Yeni kayıt
            </Link>
          ) : null}
        </CardHeader>
        <CardContent>
          <SeoForm action={editing ? updateSeoMetaAction : createSeoMetaAction} item={editing} submitLabel={editing ? "SEO güncelle" : "SEO ekle"} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kayıtlar</CardTitle>
          <CardDescription>{items.length} SEO kaydı listeleniyor.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Path</Th>
                <Th>Başlık</Th>
                <Th>NoIndex</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <Td>{item.path}</Td>
                  <Td>
                    <div className="font-medium">{item.title}</div>
                    <div className="max-w-xl truncate text-xs text-muted-foreground">{item.description}</div>
                  </Td>
                  <Td>{item.noIndex ? "Evet" : "Hayır"}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      <Link href={`/admin/seo?edit=${item.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                        <Edit3 className="h-4 w-4" aria-hidden />
                        Düzenle
                      </Link>
                      <form action={deleteSeoMetaAction}>
                        <input type="hidden" name="id" value={item.id} />
                        <Button type="submit" variant="outline" size="sm">
                          <Trash2 className="h-4 w-4" aria-hidden />
                          Sil
                        </Button>
                      </form>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </CardContent>
      </Card>
    </div>
  );
}

function SeoForm({ item, action, submitLabel }: { item?: SeoMeta; action: Action; submitLabel: string }) {
  return (
    <form action={action} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Path">
          <Input name="path" defaultValue={item?.path ?? "/"} required />
        </Field>
        <Field label="Canonical">
          <Input name="canonical" defaultValue={item?.canonical ?? ""} />
        </Field>
      </div>
      <Field label="Title">
        <Input name="title" defaultValue={item?.title} required />
      </Field>
      <Field label="Description">
        <Textarea name="description" defaultValue={item?.description} required />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="OG title">
          <Input name="ogTitle" defaultValue={item?.ogTitle ?? ""} />
        </Field>
        <Field label="OG description">
          <Textarea name="ogDescription" defaultValue={item?.ogDescription ?? ""} />
        </Field>
      </div>
      <CheckboxField name="noIndex" label="NoIndex" defaultChecked={item?.noIndex ?? false} />
      <FormSubmit label={submitLabel} icon={<Save className="h-4 w-4" aria-hidden />} />
    </form>
  );
}

async function LogsAdmin({ query, title }: { query: SearchQuery; title: string }) {
  const action = queryValue(query, "action");
  const entity = queryValue(query, "entity");
  const user = queryValue(query, "user");
  const from = queryValue(query, "from");
  const to = queryValue(query, "to");
  const where: Prisma.AuditLogWhereInput = {};

  if (action) where.action = { contains: action };
  if (entity) where.entityType = { contains: entity };
  if (user) {
    where.OR = [
      { actorId: { contains: user } },
      { actor: { is: { email: { contains: user } } } },
      { actor: { is: { name: { contains: user } } } }
    ];
  }
  const createdAt: Prisma.DateTimeFilter = {};
  if (from) createdAt.gte = new Date(from);
  if (to) createdAt.lte = endOfDay(to);
  if (createdAt.gte || createdAt.lte) where.createdAt = createdAt;

  const items = await db.auditLog.findMany({
    where,
    include: { actor: { select: { name: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: 100
  });

  return (
    <div className="space-y-6">
      <PageHeader title={title} description="AuditLog kayıtları ve temel filtreler." />
      <Card>
        <CardHeader>
          <CardTitle>Filtreler</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4 md:grid-cols-5 md:items-end">
            <Field label="Action">
              <Input name="action" defaultValue={action} />
            </Field>
            <Field label="Entity">
              <Input name="entity" defaultValue={entity} />
            </Field>
            <Field label="User">
              <Input name="user" defaultValue={user} />
            </Field>
            <Field label="Başlangıç">
              <Input name="from" type="date" defaultValue={from} />
            </Field>
            <Field label="Bitiş">
              <Input name="to" type="date" defaultValue={to} />
            </Field>
            <Button type="submit" className="md:col-span-5 md:w-fit">
              <Filter className="h-4 w-4" aria-hidden />
              Filtrele
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Kayıtlar</CardTitle>
          <CardDescription>Son 100 log kaydı listelenir.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Tarih</Th>
                <Th>Action</Th>
                <Th>Entity</Th>
                <Th>User</Th>
                <Th>Entity ID</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <Td>{formatDateTime(item.createdAt)}</Td>
                  <Td>{item.action}</Td>
                  <Td>{item.entityType}</Td>
                  <Td>{actorLabel(item)}</Td>
                  <Td>{item.entityId ?? "-"}</Td>
                </tr>
              ))}
            </tbody>
          </ResponsiveTable>
        </CardContent>
      </Card>
    </div>
  );
}

function PageHeader({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function Feedback({ query }: { query: SearchQuery }) {
  const success = queryValue(query, "success");
  const error = queryValue(query, "error");
  if (!success && !error) return null;

  const text = success ? successMessage(success) : errorMessage(error);
  return (
    <div className={`rounded-md border px-4 py-3 text-sm ${success ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}>
      {text}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium text-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

function CheckboxField({ name, label, defaultChecked }: { name: string; label: string; defaultChecked: boolean }) {
  return (
    <label className="flex h-10 items-center gap-3 rounded-md border bg-white px-3 text-sm font-medium">
      <input name={name} type="checkbox" defaultChecked={defaultChecked} className="h-4 w-4" />
      {label}
    </label>
  );
}

function FormSubmit({ label, icon }: { label: string; icon: ReactNode }) {
  return (
    <Button type="submit" className="w-fit">
      {icon}
      {label}
    </Button>
  );
}

function ResponsiveTable({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">{children}</table>
    </div>
  );
}

function Th({ children }: { children: ReactNode }) {
  return <th className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</th>;
}

function Td({ children }: { children: ReactNode }) {
  return <td className="px-3 py-3 align-top">{children}</td>;
}

function PublishBadge({ isPublished }: { isPublished: boolean }) {
  return <Badge variant={isPublished ? "default" : "outline"}>{isPublished ? "Yayında" : "Pasif"}</Badge>;
}

function RowActions({ editHref, archiveAction, id, archiveLabel }: { editHref: string; archiveAction: Action; id: string; archiveLabel: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={editHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
        <Edit3 className="h-4 w-4" aria-hidden />
        Düzenle
      </Link>
      <form action={archiveAction}>
        <input type="hidden" name="id" value={id} />
        <Button type="submit" variant="outline" size="sm">
          <EyeOff className="h-4 w-4" aria-hidden />
          {archiveLabel}
        </Button>
      </form>
    </div>
  );
}

function queryValue(query: SearchQuery, key: string) {
  const value = query[key];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function asStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asFaqArray(value: unknown): JsonFaq[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      if (typeof record.question !== "string" || typeof record.answer !== "string") return null;
      return { question: record.question, answer: record.answer };
    })
    .filter((item): item is JsonFaq => Boolean(item));
}

function joinLines(value: unknown) {
  return asStringArray(value).join("\n");
}

function joinFaqLines(value: unknown) {
  return asFaqArray(value)
    .map((item) => `${item.question} | ${item.answer}`)
    .join("\n");
}

function dateInputValue(date?: Date | null) {
  return date ? date.toISOString().slice(0, 10) : "";
}

function formatDate(date?: Date | null) {
  return date ? new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium" }).format(date) : "-";
}

function formatDateTime(date: Date) {
  return new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function endOfDay(value: string) {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}

function settingRecord(item?: SiteSetting) {
  if (!item || !item.value || typeof item.value !== "object" || Array.isArray(item.value)) return null;
  return item.value as Record<string, unknown>;
}

function settingDisplayValue(item?: SiteSetting) {
  const record = settingRecord(item);
  const value = record?.value ?? item?.value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return value;
  if (value == null) return "";
  return JSON.stringify(value);
}

function settingDisplayType(item?: SiteSetting): "text" | "textarea" | "boolean" {
  const type = settingRecord(item)?.type;
  return type === "textarea" || type === "boolean" ? type : "text";
}

function settingDisplayLabel(item?: SiteSetting) {
  const label = settingRecord(item)?.label;
  return typeof label === "string" ? label : item?.key ?? "";
}

function actorLabel(item: AuditLogWithActor) {
  if (item.actor?.name) return item.actor.name;
  if (item.actor?.email) return item.actor.email;
  return item.actorId ?? "-";
}

function successMessage(code: string) {
  const messages: Record<string, string> = {
    created: "Kayıt oluşturuldu.",
    updated: "Kayıt güncellendi.",
    archived: "Kayıt pasife alındı.",
    deleted: "Kayıt silindi."
  };
  return messages[code] ?? "İşlem tamamlandı.";
}

function errorMessage(code: string) {
  const messages: Record<string, string> = {
    validation: "Form alanlarını kontrol edin.",
    save: "Kayıt sırasında bir hata oluştu."
  };
  return messages[code] ?? "İşlem tamamlanamadı.";
}
