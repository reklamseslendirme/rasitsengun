import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma, Role } from "@prisma/client";
import {
  approveKnowledgeDocumentAction,
  archiveKnowledgeCategoryAction,
  archiveKnowledgeDocumentAction,
  archiveKnowledgeTagAction,
  upsertKnowledgeCategoryAction,
  upsertKnowledgeDocumentAction,
  upsertKnowledgeTagAction
} from "@/app/actions/legal-knowledge-actions";
import { auth } from "@/lib/auth/session";
import { db } from "@/lib/db/prisma";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CheckboxField,
  EmptyRow,
  Feedback,
  Field,
  FormCard,
  PageHeader,
  ResponsiveTable,
  SearchQuery,
  StatusPill,
  SubmitButton,
  Td,
  Th,
  dateInputValue,
  formatDate,
  queryValue
} from "@/components/admin/crm-ui";
import { knowledgeSourceTypes, processingStatuses } from "@/lib/validations/legal-knowledge";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type KnowledgeTab = "documents" | "categories" | "tags";
type CategoryItem = Prisma.KnowledgeCategoryGetPayload<{ include: { parent: true; _count: { select: { documents: true; children: true } } } }>;
type TagItem = Prisma.KnowledgeTagGetPayload<{ include: { _count: { select: { documents: true } } } }>;
type DocumentItem = Prisma.KnowledgeDocumentGetPayload<{
  include: {
    category: true;
    createdBy: { select: { name: true; email: true } };
    approvedBy: { select: { name: true; email: true } };
    tags: { include: { tag: true } };
    _count: { select: { revisions: true } };
  };
}>;

const allowedRoles: Role[] = ["SUPER_ADMIN", "ADMIN", "EDITOR", "LAWYER"];
const tabItems: Array<{ key: KnowledgeTab; label: string }> = [
  { key: "documents", label: "Belgeler" },
  { key: "categories", label: "Kategoriler" },
  { key: "tags", label: "Etiketler" }
];

const sourceTypeLabels: Record<(typeof knowledgeSourceTypes)[number], string> = {
  LAW: "Kanun",
  REGULATION: "Yönetmelik",
  SUPREME_COURT: "Yargıtay",
  COUNCIL_OF_STATE: "Danıştay",
  CONSTITUTIONAL_COURT: "AYM",
  ECHR: "AİHM",
  ARTICLE: "Makale",
  SERVICE: "Hizmet",
  FAQ: "SSS",
  CALCULATOR: "Hesaplama",
  PETITION: "Dilekçe",
  TEMPLATE: "Şablon",
  NOTE: "İç Not",
  OTHER: "Diğer"
};

export default async function LegalKnowledgeCenterPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session) redirect("/giris");
  if (!allowedRoles.includes(session.role)) redirect("/admin?error=forbidden");

  const activeTab = parseTab(queryValue(query, "tab"));
  const editId = queryValue(query, "edit");
  const canEdit = ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(session.role);
  const canPublish = ["SUPER_ADMIN", "ADMIN"].includes(session.role);
  const canApprove = ["SUPER_ADMIN", "ADMIN", "LAWYER"].includes(session.role);

  const [categories, tags, documents] = await Promise.all([
    db.knowledgeCategory.findMany({
      where: { deletedAt: null },
      include: { parent: true, _count: { select: { documents: true, children: true } } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }]
    }),
    db.knowledgeTag.findMany({
      where: { deletedAt: null },
      include: { _count: { select: { documents: true } } },
      orderBy: { name: "asc" }
    }),
    db.knowledgeDocument.findMany({
      where: { deletedAt: null },
      include: {
        category: true,
        createdBy: { select: { name: true, email: true } },
        approvedBy: { select: { name: true, email: true } },
        tags: { include: { tag: true } },
        _count: { select: { revisions: true } }
      },
      orderBy: { updatedAt: "desc" },
      take: 100
    })
  ]);

  const editingCategory = activeTab === "categories" ? categories.find((category) => category.id === editId) : undefined;
  const editingTag = activeTab === "tags" ? tags.find((tag) => tag.id === editId) : undefined;
  const editingDocument = activeTab === "documents" ? documents.find((document) => document.id === editId) : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hukuk Bilgi Merkezi"
        description="AI asistan, içerik üretimi, programatik SEO ve ileride RAG/belge analizi tarafından ortak kullanılacak hukuki bilgi kayıtları."
      />
      <Feedback query={query} />
      <TabNav activeTab={activeTab} />

      {activeTab === "documents" ? (
        <DocumentsTab
          documents={documents}
          categories={categories}
          tags={tags}
          editingDocument={editingDocument}
          canEdit={canEdit}
          canApprove={canApprove}
          canPublish={canPublish}
        />
      ) : activeTab === "categories" ? (
        <CategoriesTab categories={categories} editingCategory={editingCategory} canEdit={canEdit} canPublish={canPublish} />
      ) : (
        <TagsTab tags={tags} editingTag={editingTag} canEdit={canEdit} canPublish={canPublish} />
      )}
    </div>
  );
}

function TabNav({ activeTab }: { activeTab: KnowledgeTab }) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabItems.map((tab) => (
        <Link
          key={tab.key}
          href={`/admin/hukuk-bilgi-merkezi?tab=${tab.key}`}
          className={buttonVariants({ variant: activeTab === tab.key ? "default" : "outline", size: "sm" })}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
}

function DocumentsTab({
  documents,
  categories,
  tags,
  editingDocument,
  canEdit,
  canApprove,
  canPublish
}: {
  documents: DocumentItem[];
  categories: CategoryItem[];
  tags: TagItem[];
  editingDocument?: DocumentItem;
  canEdit: boolean;
  canApprove: boolean;
  canPublish: boolean;
}) {
  return (
    <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
      {canEdit ? (
        <FormCard title={editingDocument ? "Belgeyi düzenle" : "Yeni belge"} description="Bu fazda embedding, OCR veya retrieval çalışmaz; yalnızca kaynak veri kaydı hazırlanır.">
          <DocumentForm item={editingDocument} categories={categories} tags={tags} canPublish={canPublish} />
        </FormCard>
      ) : (
        <FormCard title="Onay yetkisi" description="LAWYER rolü belge oluşturmaz; uygun kayıtları onaylar.">
          <p className="text-sm text-muted-foreground">Listeden onay bekleyen bilgi kayıtlarını inceleyebilirsiniz.</p>
        </FormCard>
      )}

      <FormCard title="Belgeler" description={`${documents.length} aktif belge listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Belge</Th>
              <Th>Kaynak</Th>
              <Th>Kullanım</Th>
              <Th>Durum</Th>
              <Th>Revizyon</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {documents.length ? (
              documents.map((document) => (
                <tr key={document.id}>
                  <Td>
                    <div className="font-medium">{document.title}</div>
                    <div className="text-xs text-muted-foreground">{document.slug}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {document.tags.map(({ tag }) => <StatusPill key={tag.id} tone="muted">{tag.name}</StatusPill>)}
                    </div>
                  </Td>
                  <Td>
                    <div>{sourceTypeLabels[document.sourceType]}</div>
                    <div className="text-xs text-muted-foreground">{document.category?.name ?? "Kategori yok"}</div>
                  </Td>
                  <Td>
                    <div className="grid gap-1 text-xs text-muted-foreground">
                      <span>AI: {yesNo(document.aiUsable)}</span>
                      <span>SEO: {yesNo(document.seoUsable)}</span>
                      <span>Asistan: {yesNo(document.assistantUsable)}</span>
                      <span>RAG: {yesNo(document.ragUsable)}</span>
                    </div>
                  </Td>
                  <Td>
                    <div className="grid gap-1">
                      <StatusPill tone={document.isPublished ? "default" : "warning"}>{document.isPublished ? "Yayında" : "Taslak"}</StatusPill>
                      <StatusPill tone={document.approvedById ? "default" : "muted"}>{document.approvedById ? "Onaylı" : "Onay bekliyor"}</StatusPill>
                    </div>
                  </Td>
                  <Td>
                    <div>{document._count.revisions}</div>
                    <div className="text-xs text-muted-foreground">{formatDate(document.updatedAt)}</div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      {canEdit ? <Link href={`/admin/hukuk-bilgi-merkezi?tab=documents&edit=${document.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link> : null}
                      {canApprove ? <InlineAction action={approveKnowledgeDocumentAction} id={document.id} returnPath="/admin/hukuk-bilgi-merkezi?tab=documents" label="Onayla" /> : null}
                      {canPublish ? <InlineAction action={archiveKnowledgeDocumentAction} id={document.id} returnPath="/admin/hukuk-bilgi-merkezi?tab=documents" label="Arşivle" /> : null}
                    </div>
                  </Td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={6} />
            )}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function CategoriesTab({ categories, editingCategory, canEdit, canPublish }: { categories: CategoryItem[]; editingCategory?: CategoryItem; canEdit: boolean; canPublish: boolean }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
      {canEdit ? (
        <FormCard title={editingCategory ? "Kategoriyi düzenle" : "Yeni kategori"} description="Parent seçimiyle kategori ağacı kurulabilir.">
          <CategoryForm item={editingCategory} categories={categories} canPublish={canPublish} />
        </FormCard>
      ) : null}
      <FormCard title="Kategoriler" description={`${categories.length} aktif kategori listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Kategori</Th>
              <Th>Üst kategori</Th>
              <Th>Sıra</Th>
              <Th>Durum</Th>
              <Th>Kayıt</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {categories.length ? (
              categories.map((category) => (
                <tr key={category.id}>
                  <Td>
                    <div className="font-medium">{category.name}</div>
                    <div className="text-xs text-muted-foreground">{category.slug}</div>
                  </Td>
                  <Td>{category.parent?.name ?? "-"}</Td>
                  <Td>{category.sortOrder}</Td>
                  <Td><StatusPill tone={category.isPublished ? "default" : "warning"}>{category.isPublished ? "Yayında" : "Taslak"}</StatusPill></Td>
                  <Td>{category._count.documents} belge / {category._count.children} alt</Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      {canEdit ? <Link href={`/admin/hukuk-bilgi-merkezi?tab=categories&edit=${category.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link> : null}
                      {canPublish ? <InlineAction action={archiveKnowledgeCategoryAction} id={category.id} returnPath="/admin/hukuk-bilgi-merkezi?tab=categories" label="Arşivle" /> : null}
                    </div>
                  </Td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={6} />
            )}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function TagsTab({ tags, editingTag, canEdit, canPublish }: { tags: TagItem[]; editingTag?: TagItem; canEdit: boolean; canPublish: boolean }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
      {canEdit ? (
        <FormCard title={editingTag ? "Etiketi düzenle" : "Yeni etiket"} description="Etiketler belge filtreleme ve sonraki RAG sınıflandırması için kullanılacak.">
          <TagForm item={editingTag} canPublish={canPublish} />
        </FormCard>
      ) : null}
      <FormCard title="Etiketler" description={`${tags.length} aktif etiket listeleniyor.`}>
        <ResponsiveTable>
          <thead>
            <tr>
              <Th>Etiket</Th>
              <Th>Açıklama</Th>
              <Th>Durum</Th>
              <Th>Belge</Th>
              <Th>İşlem</Th>
            </tr>
          </thead>
          <tbody>
            {tags.length ? (
              tags.map((tag) => (
                <tr key={tag.id}>
                  <Td>
                    <div className="font-medium">{tag.name}</div>
                    <div className="text-xs text-muted-foreground">{tag.slug}</div>
                  </Td>
                  <Td>{tag.description ?? "-"}</Td>
                  <Td><StatusPill tone={tag.isPublished ? "default" : "warning"}>{tag.isPublished ? "Yayında" : "Taslak"}</StatusPill></Td>
                  <Td>{tag._count.documents}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      {canEdit ? <Link href={`/admin/hukuk-bilgi-merkezi?tab=tags&edit=${tag.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link> : null}
                      {canPublish ? <InlineAction action={archiveKnowledgeTagAction} id={tag.id} returnPath="/admin/hukuk-bilgi-merkezi?tab=tags" label="Arşivle" /> : null}
                    </div>
                  </Td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={5} />
            )}
          </tbody>
        </ResponsiveTable>
      </FormCard>
    </div>
  );
}

function DocumentForm({ item, categories, tags, canPublish }: { item?: DocumentItem; categories: CategoryItem[]; tags: TagItem[]; canPublish: boolean }) {
  const selectedTagIds = item?.tags.map(({ tagId }) => tagId) ?? [];
  return (
    <form action={upsertKnowledgeDocumentAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/hukuk-bilgi-merkezi?tab=documents&edit=${item.id}` : "/admin/hukuk-bilgi-merkezi?tab=documents"} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title ?? ""} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug ?? ""} required />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kategori">
          <Select name="categoryId" defaultValue={item?.categoryId ?? ""}>
            <option value="">Seçiniz</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </Select>
        </Field>
        <Field label="Kaynak türü">
          <Select name="sourceType" defaultValue={item?.sourceType ?? "OTHER"}>
            {knowledgeSourceTypes.map((type) => <option key={type} value={type}>{sourceTypeLabels[type]}</option>)}
          </Select>
        </Field>
        <Field label="Güven skoru">
          <Input name="confidenceScore" type="number" min="0" max="100" defaultValue={item?.confidenceScore ?? 70} />
        </Field>
      </div>
      <Field label="Özet">
        <Textarea name="summary" defaultValue={item?.summary ?? ""} />
      </Field>
      <Field label="İçerik">
        <Textarea name="content" defaultValue={item?.content ?? ""} required className="min-h-56" />
      </Field>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Kaynak adı">
          <Input name="sourceName" defaultValue={item?.sourceName ?? ""} />
        </Field>
        <Field label="Kaynak URL">
          <Input name="sourceUrl" defaultValue={item?.sourceUrl ?? ""} />
        </Field>
        <Field label="Kaynak tarihi">
          <Input name="sourceDate" type="date" defaultValue={dateInputValue(item?.sourceDate)} />
        </Field>
        <Field label="Otorite">
          <Input name="authority" defaultValue={item?.authority ?? ""} />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Dil">
          <Input name="language" defaultValue={item?.language ?? "tr"} />
        </Field>
        <Field label="Versiyon">
          <Input name="version" defaultValue={item?.version ?? "v1"} />
        </Field>
        <Field label="Embedding durumu">
          <Select name="embeddingStatus" defaultValue={item?.embeddingStatus ?? "pending"}>
            {processingStatuses.map((status) => <option key={status} value={status}>{status}</option>)}
          </Select>
        </Field>
        <Field label="Index durumu">
          <Select name="indexStatus" defaultValue={item?.indexStatus ?? "pending"}>
            {processingStatuses.map((status) => <option key={status} value={status}>{status}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Token sayısı">
          <Input name="tokenCount" type="number" min="0" defaultValue={item?.tokenCount ?? 0} />
        </Field>
        <Field label="Chunk sayısı">
          <Input name="chunkCount" type="number" min="0" defaultValue={item?.chunkCount ?? 0} />
        </Field>
        <Field label="Son index tarihi">
          <Input name="lastIndexedAt" type="date" defaultValue={dateInputValue(item?.lastIndexedAt)} />
        </Field>
      </div>
      <Field label="Etiketler">
        <Select name="tagIds" multiple defaultValue={selectedTagIds} className="h-auto min-h-32 py-2">
          {tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
        </Select>
      </Field>
      <div className="grid gap-3 md:grid-cols-4">
        <CheckboxField name="aiUsable" label="AI kullanabilir" defaultChecked={item?.aiUsable ?? false} />
        <CheckboxField name="seoUsable" label="SEO kullanabilir" defaultChecked={item?.seoUsable ?? false} />
        <CheckboxField name="assistantUsable" label="Asistan kullanabilir" defaultChecked={item?.assistantUsable ?? false} />
        <CheckboxField name="ragUsable" label="RAG kullanabilir" defaultChecked={item?.ragUsable ?? false} />
      </div>
      {canPublish ? <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? false} /> : null}
      <SubmitButton>{item ? "Belgeyi güncelle" : "Belge oluştur"}</SubmitButton>
    </form>
  );
}

function CategoryForm({ item, categories, canPublish }: { item?: CategoryItem; categories: CategoryItem[]; canPublish: boolean }) {
  return (
    <form action={upsertKnowledgeCategoryAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/hukuk-bilgi-merkezi?tab=categories&edit=${item.id}` : "/admin/hukuk-bilgi-merkezi?tab=categories"} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Ad">
          <Input name="name" defaultValue={item?.name ?? ""} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug ?? ""} required />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Üst kategori">
          <Select name="parentId" defaultValue={item?.parentId ?? ""}>
            <option value="">Yok</option>
            {categories.filter((category) => category.id !== item?.id).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </Select>
        </Field>
        <Field label="Sıra">
          <Input name="sortOrder" type="number" min="0" defaultValue={item?.sortOrder ?? 0} />
        </Field>
      </div>
      <Field label="Açıklama">
        <Textarea name="description" defaultValue={item?.description ?? ""} />
      </Field>
      {canPublish ? <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? true} /> : null}
      <SubmitButton>{item ? "Kategoriyi güncelle" : "Kategori oluştur"}</SubmitButton>
    </form>
  );
}

function TagForm({ item, canPublish }: { item?: TagItem; canPublish: boolean }) {
  return (
    <form action={upsertKnowledgeTagAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/hukuk-bilgi-merkezi?tab=tags&edit=${item.id}` : "/admin/hukuk-bilgi-merkezi?tab=tags"} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Ad">
          <Input name="name" defaultValue={item?.name ?? ""} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug ?? ""} required />
        </Field>
      </div>
      <Field label="Açıklama">
        <Textarea name="description" defaultValue={item?.description ?? ""} />
      </Field>
      {canPublish ? <CheckboxField name="isPublished" label="Yayında" defaultChecked={item?.isPublished ?? true} /> : null}
      <SubmitButton>{item ? "Etiketi güncelle" : "Etiket oluştur"}</SubmitButton>
    </form>
  );
}

function InlineAction({ action, id, returnPath, label }: { action: (formData: FormData) => Promise<void>; id: string; returnPath: string; label: string }) {
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="returnPath" value={returnPath} />
      <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
        {label}
      </button>
    </form>
  );
}

function parseTab(value: string): KnowledgeTab {
  return tabItems.some((tab) => tab.key === value) ? value as KnowledgeTab : "documents";
}

function yesNo(value: boolean) {
  return value ? "Evet" : "Hayır";
}
