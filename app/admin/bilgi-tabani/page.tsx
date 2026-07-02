import Link from "next/link";
import { redirect } from "next/navigation";
import type { KnowledgeChunk, Prisma } from "@prisma/client";
import { upsertKnowledgeChunkAction, upsertKnowledgeSourceAction } from "@/app/actions/priority4-actions";
import { auth } from "@/lib/auth/session";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { buildSeoContentSuggestions } from "@/lib/seo/landing-pages";
import { buttonVariants } from "@/components/ui/button";
import { EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDate, queryValue } from "@/components/admin/crm-ui";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type SourceWithRelations = Prisma.KnowledgeSourceGetPayload<{ include: { createdBy: true; chunks: true } }>;

export default async function KnowledgeBaseAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  const session = await auth();
  if (!session || !canManageContent(session.role)) redirect("/admin");

  const [sources, contentSuggestions] = await Promise.all([
    db.knowledgeSource.findMany({
      include: { createdBy: true, chunks: { orderBy: { order: "asc" } } },
      orderBy: { updatedAt: "desc" },
      take: 100
    }),
    buildSeoContentSuggestions(12)
  ]);

  const editId = queryValue(query, "edit");
  const sourceId = queryValue(query, "source") || editId || sources[0]?.id || "";
  const selectedSource = sources.find((source) => source.id === sourceId);
  const editingSource = sources.find((source) => source.id === editId);
  const chunkEditId = queryValue(query, "chunk");
  const editingChunk = selectedSource?.chunks.find((chunk) => chunk.id === chunkEditId);

  return (
    <div className="space-y-6">
      <PageHeader title="Bilgi Tabanı" description="AI asistanın kullanacağı kaynak, kategori ve indekslenebilir parça kayıtlarını yönetin." />
      <Feedback query={query} />

      <FormCard title="SEO içerik önerileri" description="Şehir + hizmet aramalarından üretilecek içerik başlıkları.">
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {contentSuggestions.map((suggestion) => (
            <div key={suggestion} className="rounded-md border bg-white p-3 text-sm font-medium">
              {suggestion}
            </div>
          ))}
        </div>
      </FormCard>

      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <FormCard title={editingSource ? "Kaynağı düzenle" : "Yeni bilgi kaynağı"} description="Kaynaklar manuel, URL veya doküman kökenli olabilir.">
          <SourceForm item={editingSource} />
        </FormCard>
        <FormCard title={editingChunk ? "Parçayı düzenle" : "Yeni bilgi parçası"} description="Parçalar kaydedildiğinde mock token ve embedding indeksi hazırlanır.">
          <ChunkForm item={editingChunk} sources={sources} selectedSourceId={selectedSource?.id ?? ""} />
        </FormCard>
      </div>

      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <FormCard title="Kaynaklar" description={`${sources.length} kaynak listeleniyor.`}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Kaynak</Th>
                <Th>Tür</Th>
                <Th>Kategori</Th>
                <Th>Durum</Th>
                <Th>Parça</Th>
                <Th>Index</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {sources.length ? (
                sources.map((source) => (
                  <tr key={source.id}>
                    <Td>
                      <div className="font-medium">{source.title}</div>
                      <div className="text-xs text-muted-foreground">{source.slug}</div>
                    </Td>
                    <Td>{source.sourceType}</Td>
                    <Td>{source.category ?? "-"}</Td>
                    <Td><StatusPill tone={source.status === "published" ? "default" : source.status === "archived" ? "muted" : "warning"}>{source.status}</StatusPill></Td>
                    <Td>{source.chunkCount || source.chunks.length}</Td>
                    <Td>{source.indexedAt ? formatDate(source.indexedAt) : "Bekliyor"}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-2">
                        <Link href={`/admin/bilgi-tabani?source=${source.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Aç</Link>
                        <Link href={`/admin/bilgi-tabani?edit=${source.id}&source=${source.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                      </div>
                    </Td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={7} />
              )}
            </tbody>
          </ResponsiveTable>
        </FormCard>

        <FormCard title="Bilgi parçaları" description={selectedSource ? `${selectedSource.title} parçaları` : "Parça görmek için kaynak seçin."}>
          <ResponsiveTable>
            <thead>
              <tr>
                <Th>Sıra</Th>
                <Th>Başlık</Th>
                <Th>İçerik</Th>
                <Th>Token</Th>
                <Th>Tarih</Th>
                <Th>İşlem</Th>
              </tr>
            </thead>
            <tbody>
              {selectedSource?.chunks.length ? (
                selectedSource.chunks.map((chunk) => (
                  <tr key={chunk.id}>
                    <Td>{chunk.order}</Td>
                    <Td>{chunk.title ?? "-"}</Td>
                    <Td><div className="line-clamp-3">{chunk.content}</div></Td>
                    <Td>{chunk.tokenCount ?? "-"}</Td>
                    <Td>{formatDate(chunk.updatedAt)}</Td>
                    <Td>
                      <Link href={`/admin/bilgi-tabani?source=${selectedSource.id}&chunk=${chunk.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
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
    </div>
  );
}

function SourceForm({ item }: { item?: SourceWithRelations }) {
  return (
    <form action={upsertKnowledgeSourceAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={item ? `/admin/bilgi-tabani?edit=${item.id}&source=${item.id}` : "/admin/bilgi-tabani"} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title ?? ""} required />
        </Field>
        <Field label="Slug">
          <Input name="slug" defaultValue={item?.slug ?? ""} required />
        </Field>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label="Tür">
          <Select name="sourceType" defaultValue={item?.sourceType ?? "manual"}>
            <option value="manual">Manuel</option>
            <option value="url">URL</option>
            <option value="document">Doküman</option>
          </Select>
        </Field>
        <Field label="Kategori">
          <Input name="category" defaultValue={item?.category ?? ""} placeholder="SEO, iş hukuku, kira..." />
        </Field>
        <Field label="Durum">
          <Select name="status" defaultValue={item?.status ?? "draft"}>
            <option value="draft">Taslak</option>
            <option value="published">Yayında</option>
            <option value="archived">Arşiv</option>
          </Select>
        </Field>
        <Field label="URL">
          <Input name="url" defaultValue={item?.url ?? ""} />
        </Field>
      </div>
      <Field label="Özet">
        <Textarea name="summary" defaultValue={item?.summary ?? ""} />
      </Field>
      <Field label="Metadata JSON">
        <Textarea name="metadataText" defaultValue={item?.metadata ? JSON.stringify(item.metadata, null, 2) : ""} />
      </Field>
      <SubmitButton>{item ? "Kaynağı güncelle" : "Kaynak oluştur"}</SubmitButton>
    </form>
  );
}

function ChunkForm({ item, sources, selectedSourceId }: { item?: KnowledgeChunk; sources: Array<{ id: string; title: string }>; selectedSourceId: string }) {
  return (
    <form action={upsertKnowledgeChunkAction} className="grid gap-4">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <input type="hidden" name="returnPath" value={selectedSourceId ? `/admin/bilgi-tabani?source=${selectedSourceId}` : "/admin/bilgi-tabani"} />
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Kaynak">
          <Select name="sourceId" defaultValue={item?.sourceId ?? selectedSourceId} required>
            <option value="">Seçiniz</option>
            {sources.map((source) => <option key={source.id} value={source.id}>{source.title}</option>)}
          </Select>
        </Field>
        <Field label="Başlık">
          <Input name="title" defaultValue={item?.title ?? ""} />
        </Field>
        <Field label="Sıra">
          <Input name="order" type="number" min="0" defaultValue={item?.order ?? 0} />
        </Field>
      </div>
      <Field label="İçerik">
        <Textarea name="content" defaultValue={item?.content ?? ""} required />
      </Field>
      <Field label="Metadata JSON">
        <Textarea name="metadataText" defaultValue={item?.metadata ? JSON.stringify(item.metadata, null, 2) : ""} />
      </Field>
      <SubmitButton>{item ? "Parçayı güncelle" : "Parça ekle"}</SubmitButton>
    </form>
  );
}
