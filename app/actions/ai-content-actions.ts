"use server";

import { ContentDraftStatus, ContentDraftTargetType, IndexMode, Prisma, SeoBlockType, type Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth/session";
import { canAccessAdmin } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { generateContentDraft } from "@/lib/ai/content-provider";
import { analyzeContentDraft } from "@/lib/ai/content-guardrails";
import { writeAuditLog } from "@/lib/security/audit";
import { calculateContentScore, calculateUniquenessScore, canonicalRouteSlugForService } from "@/lib/seo/programmatic";
import { slugify } from "@/config/slugify";

type DraftWithRelations = Prisma.ContentDraftGetPayload<{ include: { city: true; serviceArea: true } }>;
type WorkflowMetadata = {
  slug?: string;
  seoTitle?: string;
  canonical?: string;
  indexMode?: IndexMode;
  processSteps?: string[];
  requiredDocuments?: string[];
  localIntro?: string;
  localExamples?: string[];
};
type PublishResult = { targetId: string; entityType: string; paths: string[] };

const optionalText = (max = 8000) => z.string().max(max).optional().or(z.literal(""));
const optionalIndexMode = z.nativeEnum(IndexMode).optional().or(z.literal(""));

const createDraftSchema = z.object({
  targetType: z.nativeEnum(ContentDraftTargetType),
  cityId: optionalText(120),
  serviceAreaId: optionalText(120),
  targetId: optionalText(120),
  prompt: optionalText(3000)
});

const updateDraftSchema = z.object({
  id: z.string().min(1),
  slug: optionalText(180),
  seoTitle: optionalText(220),
  generatedTitle: optionalText(220),
  generatedMetaDescription: optionalText(320),
  generatedSummary: optionalText(1200),
  generatedContent: optionalText(12000),
  processStepsText: optionalText(3000),
  requiredDocumentsText: optionalText(3000),
  generatedFaqText: optionalText(5000),
  localIntro: optionalText(2500),
  localExamplesText: optionalText(3000),
  generatedInternalLinksText: optionalText(4000),
  canonical: optionalText(320),
  indexMode: optionalIndexMode,
  seoRiskNotesText: optionalText(3000),
  legalRiskNotesText: optionalText(3000)
});

const transitionSchema = z.object({
  id: z.string().min(1),
  action: z.enum(["send_editor", "send_lawyer", "approve", "publish", "reject", "archive"])
});

export async function generateAiContentDraftAction(formData: FormData) {
  const session = await requireAiContentAccess();
  if (!canCreateDraft(session.role)) redirect(statusPath("error", "forbidden"));

  const parsed = createDraftSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(statusPath("error", "validation"));
  const data = parsed.data;
  const [city, serviceArea] = await Promise.all([
    data.cityId ? db.city.findUnique({ where: { id: data.cityId } }) : null,
    data.serviceAreaId ? db.serviceArea.findUnique({ where: { id: data.serviceAreaId } }) : null
  ]);
  if (data.targetType === "CITY_SERVICE_LANDING" && (!city || !serviceArea)) redirect(statusPath("error", "validation"));

  const generated = await generateContentDraft({
    targetType: data.targetType,
    cityName: city?.name,
    citySlug: city?.slug,
    serviceTitle: serviceArea?.title,
    serviceSlug: serviceArea ? canonicalRouteSlugForService(serviceArea.slug) : undefined,
    prompt: data.prompt
  });
  const draft = await db.contentDraft.create({
    data: {
      targetType: data.targetType,
      targetId: data.targetId || null,
      cityId: city?.id ?? null,
      serviceAreaId: serviceArea?.id ?? null,
      prompt: generated.prompt,
      generatedTitle: generated.generatedTitle,
      generatedMetaDescription: generated.generatedMetaDescription,
      generatedSummary: generated.generatedSummary,
      generatedContent: generated.generatedContent,
      generatedFaq: generated.generatedFaq as Prisma.InputJsonValue,
      generatedSchemaPreview: mergeWorkflowMetadata(
        generated.generatedSchemaPreview as Prisma.JsonValue,
        buildInitialWorkflowMetadata(data.targetType, generated, city, serviceArea)
      ),
      generatedInternalLinks: generated.generatedInternalLinks as Prisma.InputJsonValue,
      seoRiskNotes: generated.seoRiskNotes as Prisma.InputJsonValue,
      legalRiskNotes: generated.legalRiskNotes as Prisma.InputJsonValue,
      status: ContentDraftStatus.AI_DRAFT,
      createdById: session.sub
    }
  });

  await audit(session.sub, "aiContent.draft.create", "ContentDraft", draft.id, { targetType: data.targetType });
  revalidatePath("/admin/ai-icerik");
  redirect(`/admin/ai-icerik?draft=${draft.id}&success=created`);
}

export async function updateAiContentDraftAction(formData: FormData) {
  const session = await requireAiContentAccess();
  if (!canEditDraft(session.role)) redirect(statusPath("error", "forbidden"));

  const parsed = updateDraftSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(statusPath("error", "validation"));
  const data = parsed.data;
  const faq = parseFaqLines(data.generatedFaqText);
  const links = parseLinkLines(data.generatedInternalLinksText);
  const existing = await db.contentDraft.findUnique({ where: { id: data.id } });
  if (!existing) redirect(statusPath("error", "validation"));
  if (!canEditDraft(session.role, existing.status)) redirect(statusPath("error", "forbidden"));
  const risks = analyzeContentDraft({
    title: data.generatedTitle,
    summary: data.generatedSummary,
    content: data.generatedContent,
    faq
  });
  const metadata: WorkflowMetadata = {
    ...readWorkflowMetadata(existing.generatedSchemaPreview),
    slug: normalizeOptionalSlug(data.slug),
    seoTitle: data.seoTitle?.trim() || data.generatedTitle?.trim() || undefined,
    canonical: data.canonical?.trim() || undefined,
    indexMode: data.indexMode || undefined,
    processSteps: parseLines(data.processStepsText),
    requiredDocuments: parseLines(data.requiredDocumentsText),
    localIntro: data.localIntro?.trim() || undefined,
    localExamples: parseLines(data.localExamplesText)
  };
  const draft = await db.contentDraft.update({
    where: { id: data.id },
    data: {
      generatedTitle: data.generatedTitle || null,
      generatedMetaDescription: data.generatedMetaDescription || null,
      generatedSummary: data.generatedSummary || null,
      generatedContent: data.generatedContent || null,
      generatedFaq: faq as Prisma.InputJsonValue,
      generatedSchemaPreview: mergeWorkflowMetadata(existing.generatedSchemaPreview, metadata),
      generatedInternalLinks: links as Prisma.InputJsonValue,
      seoRiskNotes: [...parseLines(data.seoRiskNotesText), ...risks.seoRiskNotes] as Prisma.InputJsonValue,
      legalRiskNotes: [...parseLines(data.legalRiskNotesText), ...risks.legalRiskNotes] as Prisma.InputJsonValue
    }
  });

  await audit(session.sub, "aiContent.draft.update", "ContentDraft", draft.id);
  revalidatePath("/admin/ai-icerik");
  redirect(`/admin/ai-icerik?draft=${draft.id}&success=updated`);
}

export async function transitionAiContentDraftAction(formData: FormData) {
  const session = await requireAiContentAccess();
  const parsed = transitionSchema.safeParse(toObject(formData));
  if (!parsed.success) redirect(statusPath("error", "validation"));
  const { id, action } = parsed.data;
  const draft = await db.contentDraft.findUnique({ where: { id }, include: { city: true, serviceArea: true } });
  if (!draft) redirect(statusPath("error", "validation"));

  const nextStatus = nextDraftStatus(action, draft.status, session.role);
  if (!nextStatus) redirect(`/admin/ai-icerik?draft=${id}&error=forbidden`);

  let publishResult: PublishResult | null = null;
  if (action === "publish") {
    const qualityErrors = validatePublishGate(draft);
    if (qualityErrors.length) {
      await audit(session.sub, "aiContent.draft.publishBlocked", "ContentDraft", id, { reasons: qualityErrors });
      redirect(`/admin/ai-icerik?draft=${id}&error=quality&quality=${encodeURIComponent(qualityErrors.slice(0, 3).join(" | "))}`);
    }
    publishResult = await publishDraftToTarget(draft, session.sub);
  }

  const updated = await db.contentDraft.update({
    where: { id },
    data: {
      status: nextStatus,
      targetId: publishResult?.targetId ?? draft.targetId,
      reviewedById: ["send_lawyer", "approve"].includes(action) ? session.sub : draft.reviewedById,
      approvedById: action === "approve" ? session.sub : draft.approvedById,
      publishedAt: action === "publish" ? new Date() : draft.publishedAt
    }
  });

  await audit(session.sub, transitionAuditAction(action), "ContentDraft", id, {
    status: updated.status,
    targetId: publishResult?.targetId,
    targetEntityType: publishResult?.entityType
  });
  revalidatePath("/admin/ai-icerik");
  revalidatePath("/admin/programatik-seo");
  revalidatePath("/sitemap.xml");
  for (const path of publishResult?.paths ?? []) revalidatePath(path);
  redirect(`/admin/ai-icerik?draft=${id}&success=status`);
}

async function publishDraftToTarget(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  switch (draft.targetType) {
    case ContentDraftTargetType.SERVICE:
      return publishServiceAreaDraft(draft, actorId);
    case ContentDraftTargetType.ARTICLE:
      return publishArticleDraft(draft, actorId);
    case ContentDraftTargetType.FAQ:
      return publishFaqDraft(draft, actorId);
    case ContentDraftTargetType.GLOSSARY:
      return publishGlossaryDraft(draft, actorId);
    case ContentDraftTargetType.CALCULATOR:
      return publishCalculatorDraft(draft, actorId);
    case ContentDraftTargetType.CITY_SERVICE_LANDING:
      return publishCityServiceLandingDraft(draft, actorId);
  }
}

async function publishCityServiceLandingDraft(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  if (!draft.city || !draft.serviceArea) throw new Error("City and service area are required for city service landing drafts.");

  const faq = asFaqArray(draft.generatedFaq);
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const slug = metadata.slug || canonicalRouteSlugForService(draft.serviceArea.slug);
  const localExamples = metadata.localExamples?.length ? metadata.localExamples : extractExampleLines(draft.generatedContent ?? "");
  const localIntro = metadata.localIntro || draft.generatedContent;
  const processNotes = metadata.processSteps?.join("\n") || null;
  const documentNotes = metadata.requiredDocuments?.join("\n") || null;
  const contentScore = calculateContentScore({
    mainText: [draft.generatedSummary, localIntro, processNotes, documentNotes, draft.city.localContext, draft.serviceArea.longDescription].filter(Boolean).join(" "),
    faqCount: faq.length + jsonArrayLength(draft.serviceArea.faq),
    documentCount: (metadata.requiredDocuments?.length ?? 0) || jsonArrayLength(draft.serviceArea.requiredDocuments),
    processCount: (metadata.processSteps?.length ?? 0) || jsonArrayLength(draft.serviceArea.processSteps),
    hasLocalContext: Boolean(draft.city.localContext || metadata.localIntro),
    hasExamples: localExamples.length > 0,
    hasAiAnswer: Boolean(draft.generatedSummary),
    blockCount: 4
  });
  const uniquenessScore = calculateUniquenessScore({
    cityName: draft.city.name,
    title: metadata.seoTitle || draft.generatedTitle,
    description: draft.generatedMetaDescription,
    customIntro: localIntro,
    localContext: draft.city.localContext,
    localFaqCount: faq.length,
    localExamplesCount: localExamples.length
  });
  const indexMode = metadata.indexMode === IndexMode.NOINDEX || contentScore < 70 || uniquenessScore < 60
    ? IndexMode.NOINDEX
    : IndexMode.INDEX;
  const landing = await db.cityServiceLanding.upsert({
    where: { cityId_serviceAreaId: { cityId: draft.city.id, serviceAreaId: draft.serviceArea.id } },
    update: {
      slug,
      isActive: true,
      indexMode,
      canonicalUrl: metadata.canonical || null,
      customTitle: metadata.seoTitle || draft.generatedTitle,
      customDescription: draft.generatedMetaDescription,
      customIntro: localIntro,
      localExamples: localExamples as Prisma.InputJsonValue,
      localFaq: faq as Prisma.InputJsonValue,
      localProcessNotes: processNotes,
      localDocumentNotes: documentNotes,
      aiAnswerBlock: draft.generatedSummary,
      contentScore,
      uniquenessScore,
      lastGeneratedAt: new Date()
    },
    create: {
      cityId: draft.city.id,
      serviceAreaId: draft.serviceArea.id,
      slug,
      isActive: true,
      indexMode,
      canonicalUrl: metadata.canonical || null,
      customTitle: metadata.seoTitle || draft.generatedTitle,
      customDescription: draft.generatedMetaDescription,
      customIntro: localIntro,
      localExamples: localExamples as Prisma.InputJsonValue,
      localFaq: faq as Prisma.InputJsonValue,
      localProcessNotes: processNotes,
      localDocumentNotes: documentNotes,
      aiAnswerBlock: draft.generatedSummary,
      contentScore,
      uniquenessScore,
      lastGeneratedAt: new Date()
    }
  });

  const blocks = buildSeoBlocks(draft, landing.id);
  await db.seoContentBlock.deleteMany({
    where: {
      landingId: landing.id,
      type: { in: blocks.map((block) => block.type) }
    }
  });
  await db.seoContentBlock.createMany({
    data: blocks
  });
  await audit(actorId, "aiContent.draft.publishToProgrammaticSeo", "CityServiceLanding", landing.id, { draftId: draft.id, contentScore, uniquenessScore });
  return { targetId: landing.id, entityType: "CityServiceLanding", paths: [`/${draft.city.slug}/${slug}`] };
}

async function publishServiceAreaDraft(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const slug = metadata.slug || draft.serviceArea?.slug || slugify(requiredTitle(draft));
  const faq = asFaqArray(draft.generatedFaq);
  const requiredDocuments = metadata.requiredDocuments?.length ? metadata.requiredDocuments : asStringArray(draft.serviceArea?.requiredDocuments);
  const processSteps = metadata.processSteps?.length ? metadata.processSteps : asStringArray(draft.serviceArea?.processSteps);
  const relatedServices = asStringArray(draft.serviceArea?.relatedServices);
  const payload = {
    title: requiredTitle(draft),
    slug,
    shortDescription: truncate(draft.generatedSummary || draft.generatedMetaDescription || requiredTitle(draft), 500),
    longDescription: requiredContent(draft),
    seoTitle: metadata.seoTitle || requiredTitle(draft),
    seoDescription: requiredMetaDescription(draft),
    faq: faq as Prisma.InputJsonValue,
    requiredDocuments: requiredDocuments as Prisma.InputJsonValue,
    processSteps: processSteps as Prisma.InputJsonValue,
    relatedServices: relatedServices as Prisma.InputJsonValue,
    cityTargetingEnabled: draft.serviceArea?.cityTargetingEnabled ?? true,
    isPublished: true
  };
  const existing = await findServiceTarget(draft.targetId, slug);
  const item = existing
    ? await db.serviceArea.update({ where: { id: existing.id }, data: payload })
    : await db.serviceArea.create({ data: payload });

  await audit(actorId, "aiContent.draft.publishToServiceArea", "ServiceArea", item.id, { draftId: draft.id });
  const canonicalSlug = canonicalRouteSlugForService(slug);
  const paths = ["/hizmet-alanlari", `/hizmet-alanlari/${slug}`];
  if (canonicalSlug !== slug) paths.push(`/hizmet-alanlari/${canonicalSlug}`);
  return { targetId: item.id, entityType: "ServiceArea", paths };
}

async function publishArticleDraft(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const slug = metadata.slug || slugify(requiredTitle(draft));
  const payload = {
    title: requiredTitle(draft),
    slug,
    excerpt: truncate(draft.generatedSummary || requiredMetaDescription(draft), 500),
    content: requiredContent(draft),
    category: draft.serviceArea?.title ?? "Genel Hukuk",
    seoTitle: metadata.seoTitle || requiredTitle(draft),
    seoDescription: requiredMetaDescription(draft),
    isPublished: true,
    publishedAt: new Date(),
    authorId: actorId
  };
  const existing = await findArticleTarget(draft.targetId, slug);
  const item = existing
    ? await db.article.update({ where: { id: existing.id }, data: payload })
    : await db.article.create({ data: payload });

  await audit(actorId, "aiContent.draft.publishToArticle", "Article", item.id, { draftId: draft.id });
  return { targetId: item.id, entityType: "Article", paths: ["/makaleler", `/makaleler/${slug}`] };
}

async function publishFaqDraft(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  const faqItems = asFaqArray(draft.generatedFaq);
  const firstQuestion = faqItems[0]?.question || requiredTitle(draft);
  const firstAnswer = faqItems[0]?.answer || draft.generatedSummary || requiredContent(draft);
  const existingByQuestion = await db.fAQ.findUnique({ where: { question: firstQuestion } });
  const existingById = draft.targetId && !existingByQuestion ? await db.fAQ.findUnique({ where: { id: draft.targetId } }) : null;
  const existing = existingByQuestion ?? existingById;
  const item = existing
    ? await db.fAQ.update({
        where: { id: existing.id },
        data: {
          question: firstQuestion,
          answer: firstAnswer,
          category: draft.serviceArea?.title ?? "Genel Hukuk",
          isPublished: true,
          serviceAreaId: draft.serviceAreaId ?? null
        }
      })
    : await db.fAQ.create({
        data: {
          question: firstQuestion,
          answer: firstAnswer,
          category: draft.serviceArea?.title ?? "Genel Hukuk",
          isPublished: true,
          serviceAreaId: draft.serviceAreaId ?? null
        }
      });

  for (const faq of faqItems.slice(1)) {
    await db.fAQ.upsert({
      where: { question: faq.question },
      update: {
        answer: faq.answer,
        category: draft.serviceArea?.title ?? "Genel Hukuk",
        isPublished: true,
        serviceAreaId: draft.serviceAreaId ?? null
      },
      create: {
        question: faq.question,
        answer: faq.answer,
        category: draft.serviceArea?.title ?? "Genel Hukuk",
        isPublished: true,
        serviceAreaId: draft.serviceAreaId ?? null
      }
    });
  }

  await audit(actorId, "aiContent.draft.publishToFaq", "FAQ", item.id, { draftId: draft.id, faqCount: Math.max(faqItems.length, 1) });
  return { targetId: item.id, entityType: "FAQ", paths: ["/sss"] };
}

async function publishGlossaryDraft(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const slug = metadata.slug || slugify(requiredTitle(draft));
  const payload = {
    term: requiredTitle(draft),
    slug,
    definition: truncate(draft.generatedSummary || requiredMetaDescription(draft), 700),
    content: requiredContent(draft),
    seoTitle: metadata.seoTitle || requiredTitle(draft),
    seoDescription: requiredMetaDescription(draft),
    isPublished: true
  };
  const existing = await findGlossaryTarget(draft.targetId, slug);
  const item = existing
    ? await db.glossaryTerm.update({ where: { id: existing.id }, data: payload })
    : await db.glossaryTerm.create({ data: payload });

  await audit(actorId, "aiContent.draft.publishToGlossary", "GlossaryTerm", item.id, { draftId: draft.id });
  return { targetId: item.id, entityType: "GlossaryTerm", paths: ["/hukuk-sozlugu", `/hukuk-sozlugu/${slug}`] };
}

async function publishCalculatorDraft(draft: DraftWithRelations, actorId: string): Promise<PublishResult> {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const slug = metadata.slug || slugify(requiredTitle(draft));
  const existing = draft.targetId ? await db.calculatorTool.findUnique({ where: { id: draft.targetId } }) : await db.calculatorTool.findUnique({ where: { slug } });
  const payload = {
    title: requiredTitle(draft),
    slug,
    category: draft.serviceArea?.title ?? "Genel Hukuk",
    description: truncate(draft.generatedSummary || requiredContent(draft), 800),
    seoTitle: metadata.seoTitle || requiredTitle(draft),
    seoDescription: requiredMetaDescription(draft),
    disclaimer: existing?.disclaimer ?? "Bu hesaplama yalnizca genel bilgilendirme amaclidir; kesin hukuki sonuc veya hak kazanimi garantisi vermez.",
    formulaVersion: existing?.formulaVersion ?? "v1",
    isPublished: true
  };
  const item = existing
    ? await db.calculatorTool.update({ where: { id: existing.id }, data: payload })
    : await db.calculatorTool.create({ data: payload });

  await audit(actorId, "aiContent.draft.publishToCalculator", "CalculatorTool", item.id, { draftId: draft.id });
  return { targetId: item.id, entityType: "CalculatorTool", paths: ["/hesaplama-araclari", `/hesaplama-araclari/${slug}`] };
}

function buildSeoBlocks(draft: DraftWithRelations, landingId: string) {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const processContent = metadata.processSteps?.join("\n") || "Süreç; olay tarihi, belge durumu, taraflar ve başvuru yolu birlikte değerlendirilerek planlanmalıdır.";
  const documentContent = metadata.requiredDocuments?.join("\n") || "Resmi kayıtlar, tebligatlar, sözleşmeler ve olay kronolojisi ön değerlendirme için hazırlanmalıdır.";
  const exampleContent = (metadata.localExamples?.length ? metadata.localExamples : extractExampleLines(draft.generatedContent ?? "")).join("\n");
  const base = {
    landingId,
    isActive: true
  };
  return [
    { ...base, type: SeoBlockType.AI_ANSWER, title: "Kısa Cevap", content: draft.generatedSummary ?? "", order: 1 },
    { ...base, type: SeoBlockType.SUMMARY, title: "Özet", content: draft.generatedContent ?? "", order: 2 },
    { ...base, type: SeoBlockType.PROCESS, title: "Süreç", content: processContent, order: 3 },
    { ...base, type: SeoBlockType.DOCUMENTS, title: "Belgeler", content: documentContent, order: 4 },
    { ...base, type: SeoBlockType.DEADLINES, title: "Süre Riski", content: "Süreler somut olaya göre değişir; tarihlerin avukat tarafından kontrol edilmesi gerekir.", order: 5 },
    { ...base, type: SeoBlockType.COSTS, title: "Masraf ve Risk", content: "Masraf kalemleri dava türüne, harçlara ve delil ihtiyacına göre değişebilir.", order: 6 },
    { ...base, type: SeoBlockType.EXAMPLES, title: "Örnek Senaryolar", content: exampleContent, order: 7 },
    { ...base, type: SeoBlockType.CTA, title: "Ön Görüşme", content: "Ziyaretçi, belge ve olay kronolojisiyle ön görüşme formuna yönlendirilmelidir.", order: 8 }
  ].filter((item) => item.content.trim().length > 0);
}

async function requireAiContentAccess() {
  const session = await auth();
  if (!session || !canAccessAdmin(session.role)) redirect("/giris");
  return session;
}

function nextDraftStatus(action: z.infer<typeof transitionSchema>["action"], current: ContentDraftStatus, role: Role) {
  if (action === "send_editor" && (current === ContentDraftStatus.AI_DRAFT || current === ContentDraftStatus.REJECTED) && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role)) {
    return ContentDraftStatus.EDITOR_REVIEW;
  }
  if (action === "send_lawyer" && current === ContentDraftStatus.EDITOR_REVIEW && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role)) {
    return ContentDraftStatus.LAWYER_REVIEW;
  }
  if (action === "approve" && current === ContentDraftStatus.LAWYER_REVIEW && ["SUPER_ADMIN", "ADMIN", "LAWYER"].includes(role)) {
    return ContentDraftStatus.APPROVED;
  }
  if (action === "publish" && current === ContentDraftStatus.APPROVED && ["SUPER_ADMIN", "ADMIN"].includes(role)) {
    return ContentDraftStatus.PUBLISHED;
  }
  if (action === "reject" && (current === ContentDraftStatus.LAWYER_REVIEW || current === ContentDraftStatus.APPROVED) && ["SUPER_ADMIN", "ADMIN", "LAWYER"].includes(role)) {
    return ContentDraftStatus.REJECTED;
  }
  if (action === "archive" && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role)) {
    return ContentDraftStatus.ARCHIVED;
  }
  return null;
}

function canCreateDraft(role: Role) {
  return ["SUPER_ADMIN", "ADMIN", "ASSISTANT"].includes(role);
}

function canEditDraft(role: Role, status?: ContentDraftStatus) {
  const roleAllowed = ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role);
  const statusAllowed = !status || (status !== ContentDraftStatus.PUBLISHED && status !== ContentDraftStatus.ARCHIVED);
  return roleAllowed && statusAllowed;
}

function toObject(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

function statusPath(type: "success" | "error", code: string) {
  return `/admin/ai-icerik?${type}=${encodeURIComponent(code)}`;
}

function parseLines(value?: string) {
  return (value ?? "").split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean);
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

function parseLinkLines(value?: string) {
  const links: Array<{ title: string; href: string; description?: string }> = [];
  for (const line of (value ?? "").split(/\r?\n/)) {
    const [title, href, description] = line.split("|").map((item) => item?.trim());
    if (title && href) links.push(description ? { title, href, description } : { title, href });
  }
  return links;
}

function asFaqArray(value: Prisma.JsonValue | null) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      return typeof record.question === "string" && typeof record.answer === "string"
        ? { question: record.question, answer: record.answer }
        : null;
    })
    .filter((item): item is { question: string; answer: string } => Boolean(item));
}

function jsonArrayLength(value: Prisma.JsonValue) {
  return Array.isArray(value) ? value.length : 0;
}

function extractExampleLines(content: string) {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*#\s]+/, "").trim())
    .filter((line) => line.length > 30 && !line.includes("##"));
  return lines.slice(0, 4);
}

function buildInitialWorkflowMetadata(
  targetType: ContentDraftTargetType,
  generated: {
    generatedTitle: string;
    generatedMetaDescription: string;
    generatedSummary: string;
    generatedContent: string;
  },
  city: { name: string; slug: string } | null,
  serviceArea: { slug: string; processSteps: Prisma.JsonValue; requiredDocuments: Prisma.JsonValue } | null
): WorkflowMetadata {
  const slug = initialSlug(targetType, generated.generatedTitle, city, serviceArea);
  return {
    slug,
    seoTitle: generated.generatedTitle,
    canonical: initialCanonical(targetType, slug, city),
    indexMode: IndexMode.INDEX,
    processSteps: asStringArray(serviceArea?.processSteps).slice(0, 6),
    requiredDocuments: asStringArray(serviceArea?.requiredDocuments).slice(0, 8),
    localIntro: targetType === ContentDraftTargetType.CITY_SERVICE_LANDING ? generated.generatedSummary : undefined,
    localExamples: extractExampleLines(generated.generatedContent)
  };
}

function initialSlug(targetType: ContentDraftTargetType, title: string, city: { slug: string } | null, serviceArea: { slug: string } | null) {
  if (targetType === ContentDraftTargetType.CITY_SERVICE_LANDING && serviceArea) return canonicalRouteSlugForService(serviceArea.slug);
  if (targetType === ContentDraftTargetType.SERVICE && serviceArea) return serviceArea.slug;
  return slugify(title);
}

function initialCanonical(targetType: ContentDraftTargetType, slug: string, city: { slug: string } | null) {
  if (!slug) return undefined;
  if (targetType === ContentDraftTargetType.CITY_SERVICE_LANDING && city) return `/${city.slug}/${slug}`;
  if (targetType === ContentDraftTargetType.SERVICE) return `/hizmet-alanlari/${slug}`;
  if (targetType === ContentDraftTargetType.ARTICLE) return `/makaleler/${slug}`;
  if (targetType === ContentDraftTargetType.GLOSSARY) return `/hukuk-sozlugu/${slug}`;
  if (targetType === ContentDraftTargetType.CALCULATOR) return `/hesaplama-araclari/${slug}`;
  return "/sss";
}

function validatePublishGate(draft: DraftWithRelations) {
  const metadata = readWorkflowMetadata(draft.generatedSchemaPreview);
  const text = [
    draft.generatedTitle,
    metadata.seoTitle,
    draft.generatedMetaDescription,
    draft.generatedSummary,
    draft.generatedContent,
    ...(metadata.processSteps ?? []),
    ...(metadata.requiredDocuments ?? []),
    metadata.localIntro,
    ...(metadata.localExamples ?? []),
    ...asFaqArray(draft.generatedFaq).flatMap((item) => [item.question, item.answer])
  ].filter(Boolean).join(" ");
  const errors: string[] = [];

  if (draft.status !== ContentDraftStatus.APPROVED) errors.push("Avukat onayi olmadan yayinlanamaz.");
  if (!draft.generatedTitle?.trim()) errors.push("Baslik zorunlu.");
  if (!draft.generatedContent?.trim() || countWords(draft.generatedContent) < 70) errors.push("Ana icerik cok kisa.");
  if (!(metadata.seoTitle || draft.generatedTitle)?.trim()) errors.push("SEO title zorunlu.");
  if (!draft.generatedMetaDescription?.trim()) errors.push("Meta description zorunlu.");
  if (draft.targetType === ContentDraftTargetType.CITY_SERVICE_LANDING) {
    const hasLocalSignal = Boolean(
      metadata.localIntro?.trim() ||
      metadata.localExamples?.length ||
      (draft.city?.name && text.toLocaleLowerCase("tr-TR").includes(draft.city.name.toLocaleLowerCase("tr-TR")))
    );
    if (!draft.city || !draft.serviceArea) errors.push("Sehir landing icin sehir ve hizmet secilmeli.");
    if (!hasLocalSignal) errors.push("Sehir landing icin yerel giris veya yerel ornek zorunlu.");
  }
  if (hasDisallowedLegalClaim(text)) errors.push("Reklam yasagi, ustunluk veya sonuc garantisi riski tasiyan ifade var.");

  return errors;
}

function hasDisallowedLegalClaim(text: string) {
  const normalized = text.toLocaleLowerCase("tr-TR");
  const hardBlockPatterns = [
    /en iyi/,
    /rakipsiz/,
    /%100/,
    /yüzde yüz/,
    /kesin kazan/,
    /mutlaka kazan/,
    /sonu[cç] garantisi/,
    /en h[ıi]zl[ıi]/,
    /en etkili/
  ];
  if (hardBlockPatterns.some((pattern) => pattern.test(normalized))) return true;
  const hasGuarantee = /garanti|garantili/.test(normalized);
  const safeGuaranteeContext = /garanti (vermez|edilmez|yoktur)|garantisi vermez|garanti niteli[ğg]inde de[ğg]ildir/.test(normalized);
  return hasGuarantee && !safeGuaranteeContext;
}

function readWorkflowMetadata(value: Prisma.JsonValue | null): WorkflowMetadata {
  if (!isRecord(value) || !isRecord(value.contentWorkflow)) return {};
  const workflow = value.contentWorkflow;
  const indexMode = workflow.indexMode === IndexMode.INDEX || workflow.indexMode === IndexMode.NOINDEX ? workflow.indexMode : undefined;
  return {
    slug: typeof workflow.slug === "string" ? workflow.slug : undefined,
    seoTitle: typeof workflow.seoTitle === "string" ? workflow.seoTitle : undefined,
    canonical: typeof workflow.canonical === "string" ? workflow.canonical : undefined,
    indexMode,
    processSteps: asStringArray(workflow.processSteps),
    requiredDocuments: asStringArray(workflow.requiredDocuments),
    localIntro: typeof workflow.localIntro === "string" ? workflow.localIntro : undefined,
    localExamples: asStringArray(workflow.localExamples)
  };
}

function mergeWorkflowMetadata(value: Prisma.JsonValue | null, metadata: WorkflowMetadata) {
  const base = isRecord(value) ? { ...value } : {};
  return {
    ...base,
    contentWorkflow: cleanWorkflowMetadata(metadata)
  } as Prisma.InputJsonValue;
}

function cleanWorkflowMetadata(metadata: WorkflowMetadata) {
  const clean: Record<string, string | string[]> = {};
  if (metadata.slug) clean.slug = metadata.slug;
  if (metadata.seoTitle) clean.seoTitle = metadata.seoTitle;
  if (metadata.canonical) clean.canonical = metadata.canonical;
  if (metadata.indexMode) clean.indexMode = metadata.indexMode;
  if (metadata.processSteps?.length) clean.processSteps = metadata.processSteps;
  if (metadata.requiredDocuments?.length) clean.requiredDocuments = metadata.requiredDocuments;
  if (metadata.localIntro) clean.localIntro = metadata.localIntro;
  if (metadata.localExamples?.length) clean.localExamples = metadata.localExamples;
  return clean;
}

function normalizeOptionalSlug(value?: string) {
  const trimmed = value?.trim();
  return trimmed ? slugify(trimmed) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}

async function findServiceTarget(targetId: string | null, slug: string) {
  if (targetId) {
    const item = await db.serviceArea.findUnique({ where: { id: targetId } });
    if (item) return item;
  }
  return db.serviceArea.findUnique({ where: { slug } });
}

async function findArticleTarget(targetId: string | null, slug: string) {
  if (targetId) {
    const item = await db.article.findUnique({ where: { id: targetId } });
    if (item) return item;
  }
  return db.article.findUnique({ where: { slug } });
}

async function findGlossaryTarget(targetId: string | null, slug: string) {
  if (targetId) {
    const item = await db.glossaryTerm.findUnique({ where: { id: targetId } });
    if (item) return item;
  }
  return db.glossaryTerm.findUnique({ where: { slug } });
}

function requiredTitle(draft: DraftWithRelations) {
  return draft.generatedTitle?.trim() || "Basliksiz icerik";
}

function requiredContent(draft: DraftWithRelations) {
  return draft.generatedContent?.trim() || draft.generatedSummary?.trim() || requiredTitle(draft);
}

function requiredMetaDescription(draft: DraftWithRelations) {
  return truncate(draft.generatedMetaDescription || draft.generatedSummary || requiredContent(draft), 320);
}

function truncate(value: string, max: number) {
  return value.length > max ? value.slice(0, max - 1).trimEnd() : value;
}

function countWords(value: string) {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function transitionAuditAction(action: z.infer<typeof transitionSchema>["action"]) {
  const actions: Record<z.infer<typeof transitionSchema>["action"], string> = {
    send_editor: "aiContent.draft.sentToEditor",
    send_lawyer: "aiContent.draft.sentToLawyer",
    approve: "aiContent.draft.approved",
    publish: "aiContent.draft.published",
    reject: "aiContent.draft.rejected",
    archive: "aiContent.draft.archived"
  };
  return actions[action];
}

async function audit(actorId: string, action: string, entityType: string, entityId?: string | null, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId, action, entityType, entityId, metadata });
}
