import { z } from "zod";

const checkbox = z.preprocess((value) => value === "on" || value === true, z.boolean());
const optionalText = (max = 4000) => z.string().max(max).optional().or(z.literal(""));
const optionalId = z.string().optional().or(z.literal(""));
const slug = z.string().min(2).max(180).regex(/^[a-z0-9-]+$/);

export const knowledgeSourceTypes = [
  "LAW",
  "REGULATION",
  "SUPREME_COURT",
  "COUNCIL_OF_STATE",
  "CONSTITUTIONAL_COURT",
  "ECHR",
  "ARTICLE",
  "SERVICE",
  "FAQ",
  "CALCULATOR",
  "PETITION",
  "TEMPLATE",
  "NOTE",
  "OTHER"
] as const;

export const indexStatuses = ["NOT_INDEXED", "INDEXING", "INDEXED", "FAILED", "STALE"] as const;
export const embeddingStatuses = ["NOT_STARTED", "PENDING"] as const;

export const knowledgeCategoryAdminSchema = z.object({
  id: optionalId,
  name: z.string().min(2).max(160),
  slug,
  description: optionalText(1000),
  parentId: optionalId,
  sortOrder: z.coerce.number().int().min(0).max(100000).default(0),
  isPublished: checkbox.default(false),
  returnPath: optionalText(240)
});

export const knowledgeTagAdminSchema = z.object({
  id: optionalId,
  name: z.string().min(2).max(120),
  slug,
  description: optionalText(1000),
  isPublished: checkbox.default(false),
  returnPath: optionalText(240)
});

export const knowledgeDocumentAdminSchema = z.object({
  id: optionalId,
  categoryId: optionalId,
  title: z.string().min(3).max(220),
  slug,
  summary: optionalText(2500),
  content: z.string().min(10).max(50000),
  sourceType: z.enum(knowledgeSourceTypes).default("OTHER"),
  sourceName: optionalText(200),
  sourceUrl: optionalText(500),
  sourceDate: optionalText(40),
  authority: optionalText(200),
  language: z.string().min(2).max(12).default("tr"),
  version: z.string().min(1).max(40).default("v1"),
  confidenceScore: z.coerce.number().int().min(0).max(100).default(70),
  aiUsable: checkbox.default(false),
  seoUsable: checkbox.default(false),
  assistantUsable: checkbox.default(false),
  ragUsable: checkbox.default(false),
  isPublished: checkbox.default(false),
  embeddingStatus: z.enum(embeddingStatuses).default("NOT_STARTED"),
  indexStatus: z.enum(indexStatuses).default("NOT_INDEXED"),
  tokenCount: z.coerce.number().int().min(0).max(1_000_000).default(0),
  chunkCount: z.coerce.number().int().min(0).max(100_000).default(0),
  lastIndexedAt: optionalText(40),
  returnPath: optionalText(240)
});

export const knowledgeIdActionSchema = z.object({
  id: z.string().min(1),
  returnPath: optionalText(240)
});

export function emptyToNull(value?: string | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function dateOrNull(value?: string | null) {
  const text = emptyToNull(value);
  return text ? new Date(text) : null;
}
