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

type DraftWithRelations = Prisma.ContentDraftGetPayload<{ include: { city: true; serviceArea: true } }>;

const optionalText = (max = 8000) => z.string().max(max).optional().or(z.literal(""));

const createDraftSchema = z.object({
  targetType: z.nativeEnum(ContentDraftTargetType),
  cityId: optionalText(120),
  serviceAreaId: optionalText(120),
  targetId: optionalText(120),
  prompt: optionalText(3000)
});

const updateDraftSchema = z.object({
  id: z.string().min(1),
  generatedTitle: optionalText(220),
  generatedMetaDescription: optionalText(320),
  generatedSummary: optionalText(1200),
  generatedContent: optionalText(12000),
  generatedFaqText: optionalText(5000),
  generatedInternalLinksText: optionalText(4000),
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
      generatedSchemaPreview: generated.generatedSchemaPreview as Prisma.InputJsonValue,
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
  const risks = analyzeContentDraft({
    title: data.generatedTitle,
    summary: data.generatedSummary,
    content: data.generatedContent,
    faq
  });
  const draft = await db.contentDraft.update({
    where: { id: data.id },
    data: {
      generatedTitle: data.generatedTitle || null,
      generatedMetaDescription: data.generatedMetaDescription || null,
      generatedSummary: data.generatedSummary || null,
      generatedContent: data.generatedContent || null,
      generatedFaq: faq as Prisma.InputJsonValue,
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

  if (action === "publish") {
    await publishDraftToTarget(draft, session.sub);
  }

  const updated = await db.contentDraft.update({
    where: { id },
    data: {
      status: nextStatus,
      reviewedById: ["send_lawyer", "approve"].includes(action) ? session.sub : draft.reviewedById,
      approvedById: action === "approve" ? session.sub : draft.approvedById,
      publishedAt: action === "publish" ? new Date() : draft.publishedAt
    }
  });

  await audit(session.sub, `aiContent.draft.${action}`, "ContentDraft", id, { status: updated.status });
  revalidatePath("/admin/ai-icerik");
  revalidatePath("/admin/programatik-seo");
  revalidatePath("/sitemap.xml");
  redirect(`/admin/ai-icerik?draft=${id}&success=status`);
}

async function publishDraftToTarget(draft: DraftWithRelations, actorId: string) {
  if (draft.targetType !== ContentDraftTargetType.CITY_SERVICE_LANDING || !draft.city || !draft.serviceArea) return;

  const faq = asFaqArray(draft.generatedFaq);
  const slug = canonicalRouteSlugForService(draft.serviceArea.slug);
  const localExamples = extractExampleLines(draft.generatedContent ?? "");
  const contentScore = calculateContentScore({
    mainText: [draft.generatedSummary, draft.generatedContent, draft.city.localContext, draft.serviceArea.longDescription].filter(Boolean).join(" "),
    faqCount: faq.length + jsonArrayLength(draft.serviceArea.faq),
    documentCount: jsonArrayLength(draft.serviceArea.requiredDocuments),
    processCount: jsonArrayLength(draft.serviceArea.processSteps),
    hasLocalContext: Boolean(draft.city.localContext),
    hasExamples: localExamples.length > 0,
    hasAiAnswer: Boolean(draft.generatedSummary),
    blockCount: 4
  });
  const uniquenessScore = calculateUniquenessScore({
    cityName: draft.city.name,
    title: draft.generatedTitle,
    description: draft.generatedMetaDescription,
    customIntro: draft.generatedContent,
    localContext: draft.city.localContext,
    localFaqCount: faq.length,
    localExamplesCount: localExamples.length
  });
  const landing = await db.cityServiceLanding.upsert({
    where: { cityId_serviceAreaId: { cityId: draft.city.id, serviceAreaId: draft.serviceArea.id } },
    update: {
      slug,
      isActive: true,
      indexMode: contentScore < 40 ? IndexMode.NOINDEX : IndexMode.INDEX,
      customTitle: draft.generatedTitle,
      customDescription: draft.generatedMetaDescription,
      customIntro: draft.generatedContent,
      localExamples: localExamples as Prisma.InputJsonValue,
      localFaq: faq as Prisma.InputJsonValue,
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
      indexMode: contentScore < 40 ? IndexMode.NOINDEX : IndexMode.INDEX,
      customTitle: draft.generatedTitle,
      customDescription: draft.generatedMetaDescription,
      customIntro: draft.generatedContent,
      localExamples: localExamples as Prisma.InputJsonValue,
      localFaq: faq as Prisma.InputJsonValue,
      aiAnswerBlock: draft.generatedSummary,
      contentScore,
      uniquenessScore,
      lastGeneratedAt: new Date()
    }
  });

  await db.seoContentBlock.createMany({
    data: buildSeoBlocks(draft, landing.id)
  });
  await audit(actorId, "aiContent.draft.publishToProgrammaticSeo", "CityServiceLanding", landing.id, { draftId: draft.id, contentScore, uniquenessScore });
}

function buildSeoBlocks(draft: DraftWithRelations, landingId: string) {
  const base = {
    landingId,
    isActive: true
  };
  return [
    { ...base, type: SeoBlockType.AI_ANSWER, title: "Kısa Cevap", content: draft.generatedSummary ?? "", order: 1 },
    { ...base, type: SeoBlockType.SUMMARY, title: "Özet", content: draft.generatedContent ?? "", order: 2 },
    { ...base, type: SeoBlockType.PROCESS, title: "Süreç", content: "Süreç; olay tarihi, belge durumu, taraflar ve başvuru yolu birlikte değerlendirilerek planlanmalıdır.", order: 3 },
    { ...base, type: SeoBlockType.DOCUMENTS, title: "Belgeler", content: "Resmi kayıtlar, tebligatlar, sözleşmeler ve olay kronolojisi ön değerlendirme için hazırlanmalıdır.", order: 4 },
    { ...base, type: SeoBlockType.DEADLINES, title: "Süre Riski", content: "Süreler somut olaya göre değişir; tarihlerin avukat tarafından kontrol edilmesi gerekir.", order: 5 },
    { ...base, type: SeoBlockType.COSTS, title: "Masraf ve Risk", content: "Masraf kalemleri dava türüne, harçlara ve delil ihtiyacına göre değişebilir.", order: 6 },
    { ...base, type: SeoBlockType.EXAMPLES, title: "Örnek Senaryolar", content: extractExampleLines(draft.generatedContent ?? "").join("\n"), order: 7 },
    { ...base, type: SeoBlockType.CTA, title: "Ön Görüşme", content: "Ziyaretçi, belge ve olay kronolojisiyle ön görüşme formuna yönlendirilmelidir.", order: 8 }
  ].filter((item) => item.content.trim().length > 0);
}

async function requireAiContentAccess() {
  const session = await auth();
  if (!session || !canAccessAdmin(session.role)) redirect("/giris");
  return session;
}

function nextDraftStatus(action: z.infer<typeof transitionSchema>["action"], current: ContentDraftStatus, role: Role) {
  if (action === "send_editor" && current === ContentDraftStatus.AI_DRAFT && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role)) {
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
  if (action === "reject" && ["SUPER_ADMIN", "ADMIN", "LAWYER", "EDITOR"].includes(role)) {
    return ContentDraftStatus.REJECTED;
  }
  if (action === "archive" && ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role)) {
    return ContentDraftStatus.ARCHIVED;
  }
  return null;
}

function canCreateDraft(role: Role) {
  return ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR"].includes(role);
}

function canEditDraft(role: Role) {
  return ["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(role);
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

async function audit(actorId: string, action: string, entityType: string, entityId?: string | null, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId, action, entityType, entityId, metadata });
}
