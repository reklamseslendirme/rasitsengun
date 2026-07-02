import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalDisclaimer } from "@/components/legal-disclaimer";
import { StructuredData } from "@/components/seo/structured-data";
import { PageShell } from "@/components/public/page-shell";
import { getPublicArticle, getPublicArticles, getSeoMetadata } from "@/lib/content/public-content";
import { articleJsonLd } from "@/lib/seo/json-ld";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateStaticParams() {
  const articles = await getPublicArticles();
  return articles.map((article) => ({ slug: article.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await getPublicArticle(slug);
  if (!article) return {};

  return getSeoMetadata(`/makaleler/${article.slug}`, {
    title: article.seoTitle || article.title,
    description: article.seoDescription || article.excerpt
  });
}

export default async function ArticlePage({ params }: PageProps) {
  const { slug } = await params;
  const article = await getPublicArticle(slug);
  if (!article) notFound();

  return (
    <PageShell
      eyebrow={article.category}
      title={article.title}
      description={article.excerpt}
      breadcrumbs={[
        { name: "Ana Sayfa", path: "/" },
        { name: "Makaleler", path: "/makaleler" },
        { name: article.title, path: `/makaleler/${article.slug}` }
      ]}
    >
      <StructuredData data={articleJsonLd({ title: article.title, description: article.excerpt, path: `/makaleler/${article.slug}` })} />
      <article className="max-w-3xl space-y-6 text-base leading-8 text-muted-foreground">
        <LegalDisclaimer />
        <p>{article.content}</p>
      </article>
    </PageShell>
  );
}
