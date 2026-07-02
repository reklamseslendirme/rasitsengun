import Link from "next/link";
import { getPublicArticles } from "@/lib/content/public-content";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export async function ArticleList({ limit }: { limit?: number }) {
  const items = await getPublicArticles(limit);

  return (
    <div className="grid gap-4 md:grid-cols-3">
      {items.map((article) => (
        <Card key={article.slug}>
          <CardHeader>
            <CardTitle>{article.title}</CardTitle>
            <CardDescription>{article.excerpt}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href={`/makaleler/${article.slug}`} className="text-sm font-medium text-primary underline">
              Makaleyi oku
            </Link>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
