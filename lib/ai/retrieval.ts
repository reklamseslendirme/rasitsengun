import "server-only";

import type { KnowledgeSourceType } from "@prisma/client";
import { db } from "@/lib/db/prisma";
import { KNOWLEDGE_INDEX_STATUS } from "@/lib/knowledge/indexing";

export const LEGAL_RETRIEVAL_CONFIG = {
  maxResults: 4,
  maxChunksPerDocument: 2,
  minScore: 5,
  maxContextCharacters: 4500,
  candidateLimit: 180
} as const;

export type LegalKnowledgeSource = {
  documentId: string;
  chunkId: string;
  title: string;
  slug: string;
  heading: string | null;
  category: string | null;
  sourceType: KnowledgeSourceType;
  sourceName: string | null;
  sourceUrl: string | null;
  authority: string | null;
  sourceDate: string | null;
  chunkIndex: number;
  score: number;
  excerpt: string;
};

export type LegalKnowledgeRetrievalResult = {
  status: "FOUND" | "NO_SOURCES";
  queryTerms: string[];
  sources: LegalKnowledgeSource[];
  context: string;
  config: typeof LEGAL_RETRIEVAL_CONFIG;
};

const stopWords = new Set([
  "acaba",
  "ama",
  "bana",
  "ben",
  "beni",
  "bir",
  "bu",
  "icin",
  "için",
  "ile",
  "mi",
  "mu",
  "nasıl",
  "ne",
  "nedir",
  "olur",
  "var",
  "ve",
  "ya",
  "yap",
  "yaparım"
]);

export async function retrieveLegalKnowledge(input: { category: string; message: string }): Promise<LegalKnowledgeRetrievalResult> {
  const queryTerms = importantTerms(`${input.category} ${input.message}`);
  if (!queryTerms.length) {
    return emptyResult(queryTerms);
  }

  const candidates = await db.knowledgeChunk.findMany({
    where: {
      isActive: true,
      knowledgeDocumentId: { not: null },
      knowledgeDocument: {
        is: {
          deletedAt: null,
          isPublished: true,
          aiUsable: true,
          assistantUsable: true,
          ragUsable: true,
          indexStatus: KNOWLEDGE_INDEX_STATUS.INDEXED
        }
      }
    },
    include: {
      knowledgeDocument: {
        include: {
          category: true,
          tags: { include: { tag: true } }
        }
      }
    },
    orderBy: [{ knowledgeDocumentId: "asc" }, { chunkIndex: "asc" }],
    take: LEGAL_RETRIEVAL_CONFIG.candidateLimit
  });

  const scored = candidates
    .flatMap((chunk) => {
      const document = chunk.knowledgeDocument;
      if (!document) return [];

      const score = scoreChunk({
        queryTerms,
        title: document.title,
        summary: document.summary,
        category: document.category?.name ?? null,
        tags: document.tags.map(({ tag }) => tag.name),
        heading: chunk.heading,
        content: chunk.content,
        confidenceScore: Math.min(chunk.confidenceScore, document.confidenceScore)
      });

      if (score < LEGAL_RETRIEVAL_CONFIG.minScore) return [];

      return [{
        chunk,
        document,
        score
      }];
    })
    .sort((left, right) => right.score - left.score || left.chunk.chunkIndex - right.chunk.chunkIndex);

  const perDocument = new Map<string, number>();
  const selected: LegalKnowledgeSource[] = [];
  let contextCharacters = 0;

  for (const item of scored) {
    const count = perDocument.get(item.document.id) ?? 0;
    if (count >= LEGAL_RETRIEVAL_CONFIG.maxChunksPerDocument) continue;

    const excerpt = excerptForTerms(item.chunk.content, queryTerms);
    const nextContextLength = contextCharacters + excerpt.length;
    if (selected.length && nextContextLength > LEGAL_RETRIEVAL_CONFIG.maxContextCharacters) continue;

    selected.push({
      documentId: item.document.id,
      chunkId: item.chunk.id,
      title: item.document.title,
      slug: item.document.slug,
      heading: item.chunk.heading,
      category: item.document.category?.name ?? null,
      sourceType: item.document.sourceType,
      sourceName: item.document.sourceName,
      sourceUrl: item.document.sourceUrl,
      authority: item.document.authority,
      sourceDate: item.document.sourceDate?.toISOString() ?? null,
      chunkIndex: item.chunk.chunkIndex,
      score: item.score,
      excerpt
    });
    contextCharacters = nextContextLength;
    perDocument.set(item.document.id, count + 1);

    if (selected.length >= LEGAL_RETRIEVAL_CONFIG.maxResults) break;
  }

  if (!selected.length) return emptyResult(queryTerms);

  return {
    status: "FOUND",
    queryTerms,
    sources: selected,
    context: selected.map(formatSourceContext).join("\n\n"),
    config: LEGAL_RETRIEVAL_CONFIG
  };
}

function emptyResult(queryTerms: string[]): LegalKnowledgeRetrievalResult {
  return {
    status: "NO_SOURCES",
    queryTerms,
    sources: [],
    context: "",
    config: LEGAL_RETRIEVAL_CONFIG
  };
}

function scoreChunk(input: {
  queryTerms: string[];
  title: string;
  summary: string | null;
  category: string | null;
  tags: string[];
  heading: string | null;
  content: string;
  confidenceScore: number;
}) {
  const title = normalized(input.title);
  const summary = normalized(input.summary ?? "");
  const category = normalized(input.category ?? "");
  const heading = normalized(input.heading ?? "");
  const content = normalized(input.content);
  const tags = normalized(input.tags.join(" "));

  let score = 0;
  for (const term of input.queryTerms) {
    if (title.includes(term)) score += 8;
    if (heading.includes(term)) score += 6;
    if (category.includes(term)) score += 4;
    if (tags.includes(term)) score += 3;
    if (summary.includes(term)) score += 3;

    const hits = content.split(term).length - 1;
    score += Math.min(hits, 5);
  }

  return score + Math.round(input.confidenceScore / 25);
}

function importantTerms(value: string) {
  const terms = normalized(value)
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 3 && !stopWords.has(term));

  return Array.from(new Set(terms)).slice(0, 14);
}

function normalized(value: string) {
  return value
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9çğıöşü\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function excerptForTerms(content: string, queryTerms: string[]) {
  const clean = content.replace(/\s+/g, " ").trim();
  const normalizedContent = normalized(clean);
  const firstHit = queryTerms
    .map((term) => normalizedContent.indexOf(term))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)[0];

  if (firstHit === undefined) return clampExcerpt(clean);
  return clampExcerpt(clean.slice(Math.max(0, firstHit - 160)));
}

function clampExcerpt(value: string) {
  if (value.length <= 560) return value;
  return `${value.slice(0, 540).trim()}...`;
}

function formatSourceContext(source: LegalKnowledgeSource) {
  return [
    `Kaynak: ${source.title}${source.heading ? ` / ${source.heading}` : ""}`,
    `Tur: ${source.sourceType}${source.authority ? `, Otorite: ${source.authority}` : ""}`,
    source.excerpt
  ].join("\n");
}
