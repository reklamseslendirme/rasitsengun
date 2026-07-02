"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  articleAdminSchema,
  faqAdminSchema,
  faqArraySchema,
  glossaryAdminSchema,
  parseFaqLines,
  parseLines,
  seoMetaAdminSchema,
  serviceAreaAdminSchema,
  siteSettingAdminSchema
} from "@/lib/validations/admin-content";
import { auth } from "@/lib/auth/session";
import { canManageContent } from "@/lib/auth/roles";
import { db } from "@/lib/db/prisma";
import { writeAuditLog } from "@/lib/security/audit";

type Section =
  | "hizmet-alanlari"
  | "makaleler"
  | "sss"
  | "hukuk-sozlugu"
  | "site-ayarlari"
  | "seo";

async function requireContentManager() {
  const session = await auth();
  if (!session || !canManageContent(session.role)) {
    redirect("/giris");
  }
  return session;
}

function toObject(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

function sectionPath(section: Section, status: "success" | "error", code: string) {
  return `/admin/${section}?${status}=${encodeURIComponent(code)}`;
}

function dateFromInput(value?: string | null) {
  if (!value) return null;
  return new Date(value);
}

function settingValue(type: "text" | "textarea" | "boolean", value?: string) {
  if (type === "boolean") return value === "true" || value === "on";
  return value ?? "";
}

async function audit(actorId: string, action: string, entityType: string, entityId?: string | null) {
  await writeAuditLog({ actorId, action, entityType, entityId });
}

function parseServiceArea(formData: FormData) {
  const parsed = serviceAreaAdminSchema.safeParse(toObject(formData));
  if (!parsed.success) return null;

  const faq = faqArraySchema.safeParse(parseFaqLines(parsed.data.faqText));
  if (!faq.success) return null;

  return {
    ...parsed.data,
    faq: faq.data,
    requiredDocuments: parseLines(parsed.data.requiredDocumentsText),
    processSteps: parseLines(parsed.data.processStepsText),
    relatedServices: parseLines(parsed.data.relatedServicesText)
  };
}

export async function createServiceAreaAction(formData: FormData) {
  const session = await requireContentManager();
  const data = parseServiceArea(formData);
  if (!data) redirect(sectionPath("hizmet-alanlari", "error", "validation"));

  try {
    const item = await db.serviceArea.create({
      data: {
        title: data.title,
        slug: data.slug,
        shortDescription: data.shortDescription,
        longDescription: data.longDescription,
        seoTitle: data.seoTitle,
        seoDescription: data.seoDescription,
        faq: data.faq as Prisma.InputJsonValue,
        requiredDocuments: data.requiredDocuments as Prisma.InputJsonValue,
        processSteps: data.processSteps as Prisma.InputJsonValue,
        relatedServices: data.relatedServices as Prisma.InputJsonValue,
        cityTargetingEnabled: data.cityTargetingEnabled,
        isPublished: data.isPublished,
        order: data.order
      }
    });
    await audit(session.sub, "serviceArea.create", "ServiceArea", item.id);
  } catch {
    redirect(sectionPath("hizmet-alanlari", "error", "save"));
  }

  revalidatePath("/admin/hizmet-alanlari");
  revalidatePath("/hizmet-alanlari");
  redirect(sectionPath("hizmet-alanlari", "success", "created"));
}

export async function updateServiceAreaAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  const data = parseServiceArea(formData);
  if (!id || !data) redirect(sectionPath("hizmet-alanlari", "error", "validation"));

  try {
    await db.serviceArea.update({
      where: { id },
      data: {
        title: data.title,
        slug: data.slug,
        shortDescription: data.shortDescription,
        longDescription: data.longDescription,
        seoTitle: data.seoTitle,
        seoDescription: data.seoDescription,
        faq: data.faq as Prisma.InputJsonValue,
        requiredDocuments: data.requiredDocuments as Prisma.InputJsonValue,
        processSteps: data.processSteps as Prisma.InputJsonValue,
        relatedServices: data.relatedServices as Prisma.InputJsonValue,
        cityTargetingEnabled: data.cityTargetingEnabled,
        isPublished: data.isPublished,
        order: data.order
      }
    });
    await audit(session.sub, "serviceArea.update", "ServiceArea", id);
  } catch {
    redirect(sectionPath("hizmet-alanlari", "error", "save"));
  }

  revalidatePath("/admin/hizmet-alanlari");
  revalidatePath("/hizmet-alanlari");
  redirect(sectionPath("hizmet-alanlari", "success", "updated"));
}

export async function archiveServiceAreaAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(sectionPath("hizmet-alanlari", "error", "validation"));
  await db.serviceArea.update({ where: { id }, data: { isPublished: false } });
  await audit(session.sub, "serviceArea.archive", "ServiceArea", id);
  revalidatePath("/admin/hizmet-alanlari");
  revalidatePath("/hizmet-alanlari");
  redirect(sectionPath("hizmet-alanlari", "success", "archived"));
}

function parseArticle(formData: FormData) {
  const parsed = articleAdminSchema.safeParse(toObject(formData));
  return parsed.success ? parsed.data : null;
}

export async function createArticleAction(formData: FormData) {
  const session = await requireContentManager();
  const data = parseArticle(formData);
  if (!data) redirect(sectionPath("makaleler", "error", "validation"));

  try {
    const item = await db.article.create({
      data: {
        title: data.title,
        slug: data.slug,
        excerpt: data.excerpt,
        content: data.content,
        category: data.category,
        seoTitle: data.seoTitle || null,
        seoDescription: data.seoDescription || null,
        isPublished: data.isPublished,
        publishedAt: dateFromInput(data.publishedAt)
      }
    });
    await audit(session.sub, "article.create", "Article", item.id);
  } catch {
    redirect(sectionPath("makaleler", "error", "save"));
  }

  revalidatePath("/admin/makaleler");
  revalidatePath("/makaleler");
  redirect(sectionPath("makaleler", "success", "created"));
}

export async function updateArticleAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  const data = parseArticle(formData);
  if (!id || !data) redirect(sectionPath("makaleler", "error", "validation"));

  try {
    await db.article.update({
      where: { id },
      data: {
        title: data.title,
        slug: data.slug,
        excerpt: data.excerpt,
        content: data.content,
        category: data.category,
        seoTitle: data.seoTitle || null,
        seoDescription: data.seoDescription || null,
        isPublished: data.isPublished,
        publishedAt: dateFromInput(data.publishedAt)
      }
    });
    await audit(session.sub, "article.update", "Article", id);
  } catch {
    redirect(sectionPath("makaleler", "error", "save"));
  }

  revalidatePath("/admin/makaleler");
  revalidatePath("/makaleler");
  redirect(sectionPath("makaleler", "success", "updated"));
}

export async function archiveArticleAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(sectionPath("makaleler", "error", "validation"));
  await db.article.update({ where: { id }, data: { isPublished: false } });
  await audit(session.sub, "article.archive", "Article", id);
  revalidatePath("/admin/makaleler");
  revalidatePath("/makaleler");
  redirect(sectionPath("makaleler", "success", "archived"));
}

function parseFaq(formData: FormData) {
  const parsed = faqAdminSchema.safeParse(toObject(formData));
  return parsed.success ? parsed.data : null;
}

export async function createFaqAction(formData: FormData) {
  const session = await requireContentManager();
  const data = parseFaq(formData);
  if (!data) redirect(sectionPath("sss", "error", "validation"));

  try {
    const item = await db.fAQ.create({ data });
    await audit(session.sub, "faq.create", "FAQ", item.id);
  } catch {
    redirect(sectionPath("sss", "error", "save"));
  }

  revalidatePath("/admin/sss");
  revalidatePath("/sss");
  redirect(sectionPath("sss", "success", "created"));
}

export async function updateFaqAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  const data = parseFaq(formData);
  if (!id || !data) redirect(sectionPath("sss", "error", "validation"));

  try {
    await db.fAQ.update({ where: { id }, data });
    await audit(session.sub, "faq.update", "FAQ", id);
  } catch {
    redirect(sectionPath("sss", "error", "save"));
  }

  revalidatePath("/admin/sss");
  revalidatePath("/sss");
  redirect(sectionPath("sss", "success", "updated"));
}

export async function archiveFaqAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(sectionPath("sss", "error", "validation"));
  await db.fAQ.update({ where: { id }, data: { isPublished: false } });
  await audit(session.sub, "faq.archive", "FAQ", id);
  revalidatePath("/admin/sss");
  revalidatePath("/sss");
  redirect(sectionPath("sss", "success", "archived"));
}

function parseGlossary(formData: FormData) {
  const parsed = glossaryAdminSchema.safeParse(toObject(formData));
  return parsed.success ? parsed.data : null;
}

export async function createGlossaryTermAction(formData: FormData) {
  const session = await requireContentManager();
  const data = parseGlossary(formData);
  if (!data) redirect(sectionPath("hukuk-sozlugu", "error", "validation"));

  try {
    const item = await db.glossaryTerm.create({
      data: { ...data, content: data.content || null }
    });
    await audit(session.sub, "glossary.create", "GlossaryTerm", item.id);
  } catch {
    redirect(sectionPath("hukuk-sozlugu", "error", "save"));
  }

  revalidatePath("/admin/hukuk-sozlugu");
  revalidatePath("/hukuk-sozlugu");
  redirect(sectionPath("hukuk-sozlugu", "success", "created"));
}

export async function updateGlossaryTermAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  const data = parseGlossary(formData);
  if (!id || !data) redirect(sectionPath("hukuk-sozlugu", "error", "validation"));

  try {
    await db.glossaryTerm.update({
      where: { id },
      data: { ...data, content: data.content || null }
    });
    await audit(session.sub, "glossary.update", "GlossaryTerm", id);
  } catch {
    redirect(sectionPath("hukuk-sozlugu", "error", "save"));
  }

  revalidatePath("/admin/hukuk-sozlugu");
  revalidatePath("/hukuk-sozlugu");
  redirect(sectionPath("hukuk-sozlugu", "success", "updated"));
}

export async function archiveGlossaryTermAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(sectionPath("hukuk-sozlugu", "error", "validation"));
  await db.glossaryTerm.update({ where: { id }, data: { isPublished: false } });
  await audit(session.sub, "glossary.archive", "GlossaryTerm", id);
  revalidatePath("/admin/hukuk-sozlugu");
  revalidatePath("/hukuk-sozlugu");
  redirect(sectionPath("hukuk-sozlugu", "success", "archived"));
}

function parseSiteSetting(formData: FormData) {
  const parsed = siteSettingAdminSchema.safeParse(toObject(formData));
  return parsed.success ? parsed.data : null;
}

export async function upsertSiteSettingAction(formData: FormData) {
  const session = await requireContentManager();
  const data = parseSiteSetting(formData);
  if (!data) redirect(sectionPath("site-ayarlari", "error", "validation"));

  try {
    const item = await db.siteSetting.upsert({
      where: { key: data.key },
      update: {
        value: { label: data.label, type: data.type, value: settingValue(data.type, data.value) },
        group: data.group
      },
      create: {
        key: data.key,
        value: { label: data.label, type: data.type, value: settingValue(data.type, data.value) },
        group: data.group
      }
    });
    await audit(session.sub, "siteSetting.upsert", "SiteSetting", item.id);
  } catch {
    redirect(sectionPath("site-ayarlari", "error", "save"));
  }

  revalidatePath("/admin/site-ayarlari");
  revalidatePath("/");
  redirect(sectionPath("site-ayarlari", "success", "updated"));
}

export async function deleteSiteSettingAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(sectionPath("site-ayarlari", "error", "validation"));

  try {
    await db.siteSetting.delete({ where: { id } });
    await audit(session.sub, "siteSetting.delete", "SiteSetting", id);
  } catch {
    redirect(sectionPath("site-ayarlari", "error", "save"));
  }

  revalidatePath("/admin/site-ayarlari");
  redirect(sectionPath("site-ayarlari", "success", "deleted"));
}

function parseSeoMeta(formData: FormData) {
  const parsed = seoMetaAdminSchema.safeParse(toObject(formData));
  return parsed.success ? parsed.data : null;
}

export async function createSeoMetaAction(formData: FormData) {
  const session = await requireContentManager();
  const data = parseSeoMeta(formData);
  if (!data) redirect(sectionPath("seo", "error", "validation"));

  try {
    const item = await db.seoMeta.create({
      data: {
        path: data.path,
        title: data.title,
        description: data.description,
        canonical: data.canonical || null,
        noIndex: data.noIndex,
        ogTitle: data.ogTitle || null,
        ogDescription: data.ogDescription || null
      }
    });
    await audit(session.sub, "seoMeta.create", "SeoMeta", item.id);
  } catch {
    redirect(sectionPath("seo", "error", "save"));
  }

  revalidatePath("/admin/seo");
  revalidatePath(data.path);
  redirect(sectionPath("seo", "success", "created"));
}

export async function updateSeoMetaAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  const data = parseSeoMeta(formData);
  if (!id || !data) redirect(sectionPath("seo", "error", "validation"));

  try {
    await db.seoMeta.update({
      where: { id },
      data: {
        path: data.path,
        title: data.title,
        description: data.description,
        canonical: data.canonical || null,
        noIndex: data.noIndex,
        ogTitle: data.ogTitle || null,
        ogDescription: data.ogDescription || null
      }
    });
    await audit(session.sub, "seoMeta.update", "SeoMeta", id);
  } catch {
    redirect(sectionPath("seo", "error", "save"));
  }

  revalidatePath("/admin/seo");
  revalidatePath(data.path);
  redirect(sectionPath("seo", "success", "updated"));
}

export async function deleteSeoMetaAction(formData: FormData) {
  const session = await requireContentManager();
  const id = String(formData.get("id") ?? "");
  if (!id) redirect(sectionPath("seo", "error", "validation"));

  try {
    await db.seoMeta.delete({ where: { id } });
    await audit(session.sub, "seoMeta.delete", "SeoMeta", id);
  } catch {
    redirect(sectionPath("seo", "error", "save"));
  }

  revalidatePath("/admin/seo");
  redirect(sectionPath("seo", "success", "deleted"));
}
