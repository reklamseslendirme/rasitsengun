import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { upsertCalculatorToolAction, toggleCalculatorToolPublishAction } from "@/app/actions/calculator-admin-actions";
import { requireAdminPermission } from "@/lib/auth/admin-guard";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CheckboxField, EmptyRow, Feedback, Field, FormCard, PageHeader, ResponsiveTable, SearchQuery, StatusPill, SubmitButton, Td, Th, formatDateTime, queryValue } from "@/components/admin/crm-ui";

export const dynamic = "force-dynamic";

type PageProps = { searchParams?: Promise<SearchQuery> };
type ToolRow = Prisma.CalculatorToolGetPayload<{ include: { _count: { select: { results: true } } } }> & { leadCount: number };
type ResultRow = Prisma.CalculationResultGetPayload<{ include: { calculator: true; lead: true; user: true } }>;

export default async function CalculatorAdminPage({ searchParams }: PageProps) {
  const query = (await searchParams) ?? {};
  await requireAdminPermission(canManageContent, "/admin/hesaplama-araclari");

  const baseTools = await db.calculatorTool.findMany({
    include: { _count: { select: { results: true } } },
    orderBy: [{ category: "asc" }, { title: "asc" }]
  });
  const tools: ToolRow[] = await Promise.all(
    baseTools.map(async (tool) => ({
      ...tool,
      leadCount: await db.calculationResult.count({ where: { calculatorSlug: tool.slug, leadId: { not: null } } })
    }))
  );
  const results = await db.calculationResult.findMany({
    include: { calculator: true, lead: true, user: true },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const editing = tools.find((tool) => tool.id === queryValue(query, "edit")) ?? tools[0];

  return (
    <div className="space-y-6">
      <PageHeader title="Hesaplama Araçları" description="SEO araçları, formül versiyonları, disclaimer metinleri ve kayıtlı sonuçlar." />
      <Feedback query={query} />

      <div className="grid gap-6 xl:grid-cols-[0.82fr_1.18fr]">
        <ToolForm tool={editing} />
        <ToolList tools={tools} selectedId={editing?.id} />
      </div>

      <ResultsTable results={results} />
    </div>
  );
}

function ToolForm({ tool }: { tool?: ToolRow }) {
  return (
    <FormCard title={tool ? "Aracı düzenle" : "Yeni araç"} description="Formül kod tarafında versiyonlanır; burada SEO, yayın ve açıklama alanları yönetilir.">
      <form action={upsertCalculatorToolAction} className="grid gap-4">
        {tool ? <input type="hidden" name="id" value={tool.id} /> : null}
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Başlık"><Input name="title" defaultValue={tool?.title ?? ""} required /></Field>
          <Field label="Slug"><Input name="slug" defaultValue={tool?.slug ?? ""} required /></Field>
        </div>
        <div className="grid gap-4 md:grid-cols-[1fr_0.7fr_auto]">
          <Field label="Kategori"><Input name="category" defaultValue={tool?.category ?? ""} required /></Field>
          <Field label="Formül versiyonu"><Input name="formulaVersion" defaultValue={tool?.formulaVersion ?? "v1"} required /></Field>
          <CheckboxField name="isPublished" label="Yayında" defaultChecked={tool?.isPublished ?? true} />
        </div>
        <Field label="Açıklama"><Textarea name="description" defaultValue={tool?.description ?? ""} required /></Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="SEO title"><Input name="seoTitle" defaultValue={tool?.seoTitle ?? ""} required /></Field>
          <Field label="SEO description"><Input name="seoDescription" defaultValue={tool?.seoDescription ?? ""} required /></Field>
        </div>
        <Field label="Disclaimer"><Textarea name="disclaimer" defaultValue={tool?.disclaimer ?? ""} required /></Field>
        <SubmitButton>Kaydet</SubmitButton>
      </form>
    </FormCard>
  );
}

function ToolList({ tools, selectedId }: { tools: ToolRow[]; selectedId?: string }) {
  return (
    <FormCard title="Araç listesi" description={`${tools.length} hesaplama aracı yönetiliyor.`}>
      <ResponsiveTable>
        <thead>
          <tr>
            <Th>Araç</Th>
            <Th>Kategori</Th>
            <Th>Sonuç</Th>
            <Th>Lead</Th>
            <Th>Durum</Th>
            <Th>İşlem</Th>
          </tr>
        </thead>
        <tbody>
          {tools.length ? tools.map((tool) => (
            <tr key={tool.id} className={tool.id === selectedId ? "bg-secondary/60" : undefined}>
              <Td>
                <div className="font-medium">{tool.title}</div>
                <div className="text-xs text-muted-foreground">{tool.slug} · {tool.formulaVersion}</div>
              </Td>
              <Td>{tool.category}</Td>
              <Td>{tool._count.results}</Td>
              <Td>{tool.leadCount}</Td>
              <Td><StatusPill tone={tool.isPublished ? "default" : "muted"}>{tool.isPublished ? "Yayında" : "Pasif"}</StatusPill></Td>
              <Td>
                <div className="flex flex-wrap gap-2">
                  <Link href={`/admin/hesaplama-araclari?edit=${tool.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Düzenle</Link>
                  <Link href={`/hesaplama-araclari/${tool.slug}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Aç</Link>
                  <form action={toggleCalculatorToolPublishAction}>
                    <input type="hidden" name="id" value={tool.id} />
                    <button className={buttonVariants({ variant: "outline", size: "sm" })}>Yayın/Pasif</button>
                  </form>
                </div>
              </Td>
            </tr>
          )) : <EmptyRow colSpan={6} />}
        </tbody>
      </ResponsiveTable>
    </FormCard>
  );
}

function ResultsTable({ results }: { results: ResultRow[] }) {
  return (
    <FormCard title="Hesaplama sonuçları" description="Son 100 sonuç, lead bağlantısı ve kaynak bilgisi.">
      <ResponsiveTable>
        <thead>
          <tr>
            <Th>Araç</Th>
            <Th>Kaynak</Th>
            <Th>Lead</Th>
            <Th>Kullanıcı</Th>
            <Th>Sonuç özeti</Th>
            <Th>Tarih</Th>
          </tr>
        </thead>
        <tbody>
          {results.length ? results.map((result) => (
            <tr key={result.id}>
              <Td>
                <div className="font-medium">{result.calculator.title}</div>
                <div className="text-xs text-muted-foreground">{result.calculatorSlug}</div>
              </Td>
              <Td><div className="break-all">{result.sourcePath}</div></Td>
              <Td>{result.lead ? <Link className="underline" href={`/admin/leads?lead=${result.lead.id}`}>{result.lead.fullName}</Link> : "-"}</Td>
              <Td>{result.user?.email ?? "-"}</Td>
              <Td><ResultSummary value={result.resultData} /></Td>
              <Td>{formatDateTime(result.createdAt)}</Td>
            </tr>
          )) : <EmptyRow colSpan={6} />}
        </tbody>
      </ResponsiveTable>
    </FormCard>
  );
}

function ResultSummary({ value }: { value: Prisma.JsonValue }) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return <span>-</span>;
  const record = value as Record<string, unknown>;
  return (
    <div className="max-w-md text-xs leading-5 text-muted-foreground">
      <p className="font-medium text-foreground">{typeof record.title === "string" ? record.title : "Sonuç"}</p>
      <p>{typeof record.summary === "string" ? record.summary : JSON.stringify(value).slice(0, 180)}</p>
    </div>
  );
}
