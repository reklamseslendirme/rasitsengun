"use server";

import { CanonicalMode, IndexMode, Prisma, SeoBlockType, SeoIssueStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth/session";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { writeAuditLog } from "@/lib/security/audit";
import { calculateContentScore, calculateUniquenessScore, generateProgrammaticSeoAuditIssues } from "@/lib/seo/programmatic";
import { slugify } from "@/config/slugify";

async function requireContentManager() {
  const session = await auth();
  if (!session || !canManageContent(session.role)) redirect("/giris");
  return session;
}

const optionalText = (max = 5000) => z.string().max(max).optional().or(z.literal(""));
const checkbox = z.preprocess((value) => value === "on" || value === "true", z.boolean());

const citySchema = z.object({
  id: optionalText(120),
  name: z.string().min(2).max(80),
  slug: optionalText(100),
  region: optionalText(80),
  plateCode: optionalText(4),
  isActive: checkbox.default(false),
  seoTitleTemplate: optionalText(180),
  seoDescriptionTemplate: optionalText(260),
  introTemplate: optionalText(800),
  localContext: optionalText(2500),
  returnPath: optionalText(240)
});

const profileSchema = z.object({
  id: optionalText(120),
  serviceAreaId: z.string().min(1),
  searchIntent: z.string().min(5).max(500),
  primaryKeyword: z.string().min(2).max(160),
  secondaryKeywordsText: optionalText(1200),
  contentDepth: z.coerce.number().int().min(0).max(100).default(70),
  canonicalMode: z.nativeEnum(CanonicalMode).default(CanonicalMode.SELF),
  indexMode: z.nativeEnum(IndexMode).default(IndexMode.INDEX),
  aiSummary: optionalText(1000),
  requiredSectionsText: optionalText(1200),
  schemaTypesText: optionalText(1200),
  returnPath: optionalText(240)
});

const landingSchema = z.object({
  id: optionalText(120),
  cityId: z.string().min(1),
  serviceAreaId: z.string().min(1),
  slug: z.string().min(2).max(140),
  isActive: checkbox.default(false),
  indexMode: z.nativeEnum(IndexMode).default(IndexMode.INDEX),
  canonicalUrl: optionalText(260),
  customTitle: optionalText(180),
  customDescription: optionalText(320),
  customIntro: optionalText(2500),
  localExamplesText: optionalText(2500),
  localFaqText: optionalText(3000),
  localProcessNotes: optionalText(1200),
  localDocumentNotes: optionalText(1200),
  aiAnswerBlock: optionalText(1200),
  returnPath: optionalText(240)
});

const blockSchema = z.object({
  id: optionalText(120),
  serviceAreaId: optionalText(120),
  cityId: optionalText(120),
  landingId: optionalText(120),
  type: z.nativeEnum(SeoBlockType),
  title: z.string().min(2).max(160),
  content: z.string().min(5).max(6000),
  order: z.coerce.number().int().min(0).default(0),
  isActive: checkbox.default(false),
  returnPath: optionalText(240)
});

export async function upsertProgrammaticCityAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = citySchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(withStatus("/admin/programatik-seo?tab=sehirler", "error", "validation"));
  const data = parsed.data;
  const slug = slugify(data.slug || data.name);

  try {
    const item = data.id
      ? await db.city.update({
          where: { id: data.id },
          data: cityData(data, slug)
        })
      : await db.city.create({ data: { ...cityData(data, slug), slug } });
    await audit(session.sub, data.id ? "programmaticSeo.city.update" : "programmaticSeo.city.create", "City", item.id);
  } catch {
    redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=sehirler", "error", "save"));
  }

  revalidatePath("/admin/programatik-seo");
  revalidatePath("/sitemap.xml");
  redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=sehirler", "success", data.id ? "updated" : "created"));
}

export async function toggleProgrammaticCityAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(withStatus("/admin/programatik-seo?tab=sehirler", "error", "validation"));
  const city = await db.city.findUnique({ where: { id } });
  if (!city) redirect(withStatus("/admin/programatik-seo?tab=sehirler", "error", "validation"));
  await db.city.update({ where: { id }, data: { isActive: !city.isActive } });
  await audit(session.sub, "programmaticSeo.city.toggle", "City", id);
  revalidatePath("/admin/programatik-seo");
  revalidatePath("/sitemap.xml");
  redirect(withStatus("/admin/programatik-seo?tab=sehirler", "success", "status"));
}

export async function upsertServiceSeoProfileAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = profileSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(withStatus("/admin/programatik-seo?tab=profiller", "error", "validation"));
  const data = parsed.data;
  const payload = {
    serviceAreaId: data.serviceAreaId,
    searchIntent: data.searchIntent,
    primaryKeyword: data.primaryKeyword,
    secondaryKeywords: parseLines(data.secondaryKeywordsText) as Prisma.InputJsonValue,
    contentDepth: data.contentDepth,
    canonicalMode: data.canonicalMode,
    indexMode: data.indexMode,
    aiSummary: data.aiSummary || null,
    requiredSections: parseLines(data.requiredSectionsText) as Prisma.InputJsonValue,
    schemaTypes: parseLines(data.schemaTypesText) as Prisma.InputJsonValue
  };

  try {
    const item = await db.serviceSeoProfile.upsert({
      where: { serviceAreaId: data.serviceAreaId },
      update: payload,
      create: payload
    });
    await audit(session.sub, "programmaticSeo.profile.upsert", "ServiceSeoProfile", item.id);
  } catch {
    redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=profiller", "error", "save"));
  }

  revalidatePath("/admin/programatik-seo");
  revalidatePath("/sitemap.xml");
  redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=profiller", "success", "updated"));
}

export async function upsertCityServiceLandingAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = landingSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(withStatus("/admin/programatik-seo?tab=landing", "error", "validation"));
  const data = parsed.data;
  const [city, service] = await Promise.all([
    db.city.findUnique({ where: { id: data.cityId } }),
    db.serviceArea.findUnique({ where: { id: data.serviceAreaId } })
  ]);
  if (!city || !service) redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=landing", "error", "validation"));

  const localExamples = parseLines(data.localExamplesText);
  const localFaq = parseFaqLines(data.localFaqText);
  const contentScore = calculateContentScore({
    mainText: [
      data.customIntro,
      city.localContext,
      service.longDescription,
      data.localProcessNotes,
      data.localDocumentNotes,
      data.aiAnswerBlock
    ].filter(Boolean).join(" "),
    faqCount: localFaq.length + jsonArrayLength(service.faq),
    documentCount: jsonArrayLength(service.requiredDocuments),
    processCount: jsonArrayLength(service.processSteps),
    hasLocalContext: Boolean(city.localContext),
    hasExamples: localExamples.length > 0,
    hasAiAnswer: Boolean(data.aiAnswerBlock),
    blockCount: 0
  });
  const uniquenessScore = calculateUniquenessScore({
    cityName: city.name,
    title: data.customTitle,
    description: data.customDescription,
    customIntro: data.customIntro,
    localContext: city.localContext,
    localFaqCount: localFaq.length,
    localExamplesCount: localExamples.length
  });

  try {
    const payload = {
      cityId: data.cityId,
      serviceAreaId: data.serviceAreaId,
      slug: slugify(data.slug),
      isActive: data.isActive,
      indexMode: contentScore < 40 ? IndexMode.NOINDEX : data.indexMode,
      canonicalUrl: data.canonicalUrl || null,
      customTitle: data.customTitle || null,
      customDescription: data.customDescription || null,
      customIntro: data.customIntro || null,
      localExamples: localExamples as Prisma.InputJsonValue,
      localFaq: localFaq as Prisma.InputJsonValue,
      localProcessNotes: data.localProcessNotes || null,
      localDocumentNotes: data.localDocumentNotes || null,
      aiAnswerBlock: data.aiAnswerBlock || null,
      contentScore,
      uniquenessScore,
      lastGeneratedAt: new Date()
    };
    const item = data.id
      ? await db.cityServiceLanding.update({ where: { id: data.id }, data: payload })
      : await db.cityServiceLanding.upsert({
          where: { cityId_serviceAreaId: { cityId: data.cityId, serviceAreaId: data.serviceAreaId } },
          update: payload,
          create: payload
        });
    await audit(session.sub, "programmaticSeo.landing.upsert", "CityServiceLanding", item.id, { contentScore, uniquenessScore });
  } catch {
    redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=landing", "error", "save"));
  }

  revalidatePath("/admin/programatik-seo");
  revalidatePath(`/${city.slug}/${slugify(data.slug)}`);
  revalidatePath("/sitemap.xml");
  redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=landing", "success", "updated"));
}

export async function upsertSeoContentBlockAction(formData: FormData) {
  const session = await requireContentManager();
  const parsed = blockSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(withStatus("/admin/programatik-seo?tab=bloklar", "error", "validation"));
  const data = parsed.data;
  const payload = {
    serviceAreaId: data.serviceAreaId || null,
    cityId: data.cityId || null,
    landingId: data.landingId || null,
    type: data.type,
    title: data.title,
    content: data.content,
    order: data.order,
    isActive: data.isActive
  };

  try {
    const item = data.id
      ? await db.seoContentBlock.update({ where: { id: data.id }, data: payload })
      : await db.seoContentBlock.create({ data: payload });
    await audit(session.sub, "programmaticSeo.block.upsert", "SeoContentBlock", item.id);
  } catch {
    redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=bloklar", "error", "save"));
  }

  revalidatePath("/admin/programatik-seo");
  revalidatePath("/sitemap.xml");
  redirect(withStatus(data.returnPath || "/admin/programatik-seo?tab=bloklar", "success", data.id ? "updated" : "created"));
}

export async function updateSeoAuditIssueStatusAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "") as SeoIssueStatus;
  if (!id || !Object.values(SeoIssueStatus).includes(status)) redirect(withStatus("/admin/programatik-seo?tab=audit", "error", "validation"));
  await db.seoAuditIssue.update({ where: { id }, data: { status } });
  await audit(session.sub, "programmaticSeo.audit.status", "SeoAuditIssue", id, { status });
  revalidatePath("/admin/programatik-seo");
  redirect(withStatus("/admin/programatik-seo?tab=audit", "success", "status"));
}

export async function refreshProgrammaticSeoAuditAction() {
  const session = await requireContentManager();
  await generateProgrammaticSeoAuditIssues();
  await audit(session.sub, "programmaticSeo.audit.refresh", "SeoAuditIssue");
  revalidatePath("/admin/programatik-seo");
  redirect(withStatus("/admin/programatik-seo?tab=audit", "success", "updated"));
}

function cityData(data: z.infer<typeof citySchema>, slug: string) {
  return {
    name: data.name,
    slug,
    region: data.region || null,
    plateCode: data.plateCode || null,
    isActive: data.isActive,
    seoTitleTemplate: data.seoTitleTemplate || null,
    seoDescriptionTemplate: data.seoDescriptionTemplate || null,
    introTemplate: data.introTemplate || null,
    localContext: data.localContext || null
  };
}

function toObject(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

function parseLines(value?: string) {
  return (value ?? "")
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseFaqLines(value?: string) {
  return (value ?? "")
    .split(/\r?\n/)
    .map((line) => {
      const [question, ...answerParts] = line.split("|");
      const answer = answerParts.join("|").trim();
      return question?.trim() && answer ? { question: question.trim(), answer } : null;
    })
    .filter((item): item is { question: string; answer: string } => Boolean(item));
}

function jsonArrayLength(value: Prisma.JsonValue) {
  return Array.isArray(value) ? value.length : 0;
}

function withStatus(path: string, type: "success" | "error", code: string) {
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}${type}=${encodeURIComponent(code)}`;
}

async function audit(actorId: string, action: string, entityType: string, entityId?: string | null, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId, action, entityType, entityId, metadata });
}
