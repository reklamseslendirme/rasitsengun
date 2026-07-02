import { z } from "zod";

const checkbox = z.preprocess((value) => value === "on" || value === true, z.boolean());

export const serviceAreaAdminSchema = z.object({
  title: z.string().min(2).max(160),
  slug: z.string().min(2).max(180).regex(/^[a-z0-9-]+$/),
  shortDescription: z.string().min(10).max(600),
  longDescription: z.string().min(20).max(5000),
  seoTitle: z.string().min(2).max(180),
  seoDescription: z.string().min(10).max(300),
  faqText: z.string().max(5000).optional().or(z.literal("")),
  requiredDocumentsText: z.string().max(3000).optional().or(z.literal("")),
  processStepsText: z.string().max(3000).optional().or(z.literal("")),
  relatedServicesText: z.string().max(2000).optional().or(z.literal("")),
  cityTargetingEnabled: checkbox.default(false),
  isPublished: checkbox.default(false),
  order: z.coerce.number().int().min(0).max(10000).default(0)
});

export const articleAdminSchema = z.object({
  title: z.string().min(2).max(180),
  slug: z.string().min(2).max(180).regex(/^[a-z0-9-]+$/),
  excerpt: z.string().min(10).max(800),
  content: z.string().min(20).max(20000),
  category: z.string().min(2).max(120),
  seoTitle: z.string().max(180).optional().or(z.literal("")),
  seoDescription: z.string().max(300).optional().or(z.literal("")),
  isPublished: checkbox.default(false),
  publishedAt: z.string().optional().or(z.literal(""))
});

export const faqAdminSchema = z.object({
  question: z.string().min(5).max(300),
  answer: z.string().min(5).max(3000),
  category: z.string().min(2).max(120),
  order: z.coerce.number().int().min(0).max(10000).default(0),
  isPublished: checkbox.default(false)
});

export const glossaryAdminSchema = z.object({
  term: z.string().min(2).max(160),
  slug: z.string().min(2).max(180).regex(/^[a-z0-9-]+$/),
  definition: z.string().min(5).max(1000),
  content: z.string().max(8000).optional().or(z.literal("")),
  isPublished: checkbox.default(false)
});

export const siteSettingAdminSchema = z.object({
  key: z.string().min(2).max(120).regex(/^[a-z0-9-]+$/),
  label: z.string().min(2).max(160),
  group: z.string().min(2).max(80).default("site"),
  type: z.enum(["text", "textarea", "boolean"]),
  value: z.string().max(8000).optional().or(z.literal(""))
});

export const seoMetaAdminSchema = z.object({
  path: z.string().min(1).max(240).startsWith("/"),
  title: z.string().min(2).max(180),
  description: z.string().min(10).max(300),
  canonical: z.string().max(240).optional().or(z.literal("")),
  noIndex: checkbox.default(false),
  ogTitle: z.string().max(180).optional().or(z.literal("")),
  ogDescription: z.string().max(300).optional().or(z.literal(""))
});

export function parseLines(value?: string) {
  return (value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function parseFaqLines(value?: string) {
  return parseLines(value).map((line) => {
    const [question, ...answerParts] = line.split("|");
    const answer = answerParts.join("|").trim();
    return { question: question.trim(), answer };
  });
}

export const faqArraySchema = z.array(
  z.object({
    question: z.string().min(2).max(300),
    answer: z.string().min(2).max(3000)
  })
);
