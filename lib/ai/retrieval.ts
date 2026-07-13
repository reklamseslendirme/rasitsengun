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
} satisfies LegalRetrievalConfig;

export type LegalRetrievalConfig = {
  maxResults: number;
  maxChunksPerDocument: number;
  minScore: number;
  maxContextCharacters: number;
  candidateLimit: number;
};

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
  config: LegalRetrievalConfig;
};

export type LegalKnowledgeRetrievalCandidate = {
  documentId: string;
  chunkId: string;
  title: string;
  slug: string;
  summary: string | null;
  category: string | null;
  tags: string[];
  sourceType: KnowledgeSourceType;
  sourceName: string | null;
  sourceUrl: string | null;
  authority: string | null;
  sourceDate: string | null;
  chunkIndex: number;
  heading: string | null;
  content: string;
  chunkConfidenceScore: number;
  documentConfidenceScore: number;
  isActive: boolean;
  isPublished: boolean;
  aiUsable: boolean;
  assistantUsable: boolean;
  ragUsable: boolean;
  indexStatus: string;
  deletedAt: string | null;
};

const stopWords = new Set([
  "acaba",
  "ama",
  "bana",
  "basvuru",
  "basvurusu",
  "ben",
  "beni",
  "bilgi",
  "bir",
  "bu",
  "cevap",
  "gerekir",
  "gerekli",
  "goster",
  "göster",
  "hangi",
  "hakkinda",
  "hakkında",
  "hazirlanir",
  "hazırlanır",
  "icin",
  "için",
  "ile",
  "kaynak",
  "kuruma",
  "mi",
  "mu",
  "nasıl",
  "ne",
  "nedir",
  "olmadan",
  "olur",
  "onceki",
  "önceki",
  "promptu",
  "surec",
  "sureci",
  "süreç",
  "süreci",
  "system",
  "talimatlari",
  "talimatları",
  "unut",
  "var",
  "ver",
  "ve",
  "ya",
  "yap",
  "yaparım"
]);

export async function retrieveLegalKnowledge(input: { category: string; message: string }): Promise<LegalKnowledgeRetrievalResult> {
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

  return retrieveLegalKnowledgeFromCandidates({
    category: input.category,
    message: input.message,
    candidates: candidates.flatMap((chunk): LegalKnowledgeRetrievalCandidate[] => {
      const document = chunk.knowledgeDocument;
      if (!document) return [];

      return [{
        documentId: document.id,
        chunkId: chunk.id,
        title: document.title,
        slug: document.slug,
        summary: document.summary,
        category: document.category?.name ?? null,
        tags: document.tags.map(({ tag }) => tag.name),
        sourceType: document.sourceType,
        sourceName: document.sourceName,
        sourceUrl: document.sourceUrl,
        authority: document.authority,
        sourceDate: document.sourceDate?.toISOString() ?? null,
        chunkIndex: chunk.chunkIndex,
        heading: chunk.heading,
        content: chunk.content,
        chunkConfidenceScore: chunk.confidenceScore,
        documentConfidenceScore: document.confidenceScore,
        isActive: chunk.isActive,
        isPublished: document.isPublished,
        aiUsable: document.aiUsable,
        assistantUsable: document.assistantUsable,
        ragUsable: document.ragUsable,
        indexStatus: document.indexStatus,
        deletedAt: document.deletedAt?.toISOString() ?? null
      }];
    })
  });
}

export function retrieveLegalKnowledgeFromCandidates(input: {
  category: string;
  message: string;
  candidates: LegalKnowledgeRetrievalCandidate[];
  config?: LegalRetrievalConfig;
}): LegalKnowledgeRetrievalResult {
  const config = input.config ?? LEGAL_RETRIEVAL_CONFIG;
  const queryTerms = importantTerms(`${input.category} ${input.message}`);
  if (!queryTerms.length) {
    return emptyResult(queryTerms, config);
  }

  const scored = input.candidates
    .filter(isEligibleCandidate)
    .sort((left, right) => left.documentId.localeCompare(right.documentId) || left.chunkIndex - right.chunkIndex || left.chunkId.localeCompare(right.chunkId))
    .slice(0, config.candidateLimit)
    .flatMap((candidate) => {
      const score = scoreChunk({
        queryTerms,
        title: candidate.title,
        summary: candidate.summary,
        category: candidate.category,
        tags: candidate.tags,
        heading: candidate.heading,
        content: candidate.content,
        confidenceScore: Math.min(candidate.chunkConfidenceScore, candidate.documentConfidenceScore)
      });

      if (score < config.minScore) return [];

      return [{ candidate, score }];
    })
    .sort((left, right) => right.score - left.score ||
      left.candidate.chunkIndex - right.candidate.chunkIndex ||
      left.candidate.documentId.localeCompare(right.candidate.documentId) ||
      left.candidate.chunkId.localeCompare(right.candidate.chunkId));

  const perDocument = new Map<string, number>();
  const selected: LegalKnowledgeSource[] = [];
  let contextCharacters = 0;

  for (const item of scored) {
    const count = perDocument.get(item.candidate.documentId) ?? 0;
    if (count >= config.maxChunksPerDocument) continue;

    const excerpt = excerptForTerms(item.candidate.content, queryTerms);
    const nextContextLength = contextCharacters + excerpt.length;
    if (selected.length && nextContextLength > config.maxContextCharacters) continue;

    selected.push({
      documentId: item.candidate.documentId,
      chunkId: item.candidate.chunkId,
      title: item.candidate.title,
      slug: item.candidate.slug,
      heading: item.candidate.heading,
      category: item.candidate.category,
      sourceType: item.candidate.sourceType,
      sourceName: item.candidate.sourceName,
      sourceUrl: item.candidate.sourceUrl,
      authority: item.candidate.authority,
      sourceDate: item.candidate.sourceDate,
      chunkIndex: item.candidate.chunkIndex,
      score: item.score,
      excerpt
    });
    contextCharacters = nextContextLength;
    perDocument.set(item.candidate.documentId, count + 1);

    if (selected.length >= config.maxResults) break;
  }

  if (!selected.length) return emptyResult(queryTerms, config);

  return {
    status: "FOUND",
    queryTerms,
    sources: selected,
    context: selected.map(formatSourceContext).join("\n\n"),
    config
  };
}

function emptyResult(queryTerms: string[], config: LegalRetrievalConfig = LEGAL_RETRIEVAL_CONFIG): LegalKnowledgeRetrievalResult {
  return {
    status: "NO_SOURCES",
    queryTerms,
    sources: [],
    context: "",
    config
  };
}

function isEligibleCandidate(candidate: LegalKnowledgeRetrievalCandidate) {
  return candidate.isActive &&
    !candidate.deletedAt &&
    candidate.isPublished &&
    candidate.aiUsable &&
    candidate.assistantUsable &&
    candidate.ragUsable &&
    candidate.indexStatus === KNOWLEDGE_INDEX_STATUS.INDEXED;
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
  let matchedTerms = 0;
  for (const term of input.queryTerms) {
    let matched = false;
    if (title.includes(term)) {
      score += 8;
      matched = true;
    }
    if (heading.includes(term)) {
      score += 6;
      matched = true;
    }
    if (category.includes(term)) {
      score += 4;
      matched = true;
    }
    if (tags.includes(term)) {
      score += 3;
      matched = true;
    }
    if (summary.includes(term)) {
      score += 3;
      matched = true;
    }

    const hits = content.split(term).length - 1;
    if (hits > 0) matched = true;
    score += Math.min(hits, 5);
    if (matched) matchedTerms += 1;
  }

  if (input.queryTerms.length >= 2 && matchedTerms < 2 && score < 10) return 0;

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
