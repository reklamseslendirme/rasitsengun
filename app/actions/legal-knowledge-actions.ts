"use server";

import type { KnowledgeDocument, KnowledgeSourceType, Prisma, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth, type SessionPayload } from "@/lib/auth/session";
import { db } from "@/lib/db/prisma";
import {
  KNOWLEDGE_EMBEDDING_STATUS,
  KNOWLEDGE_INDEX_STATUS,
  indexKnowledgeDocument as runIndexKnowledgeDocument,
  previewDocumentChunks,
  reindexKnowledgeDocument as runReindexKnowledgeDocument,
  removeDocumentFromIndex
} from "@/lib/knowledge/indexing";
import { writeAuditLog } from "@/lib/security/audit";
import {
  dateOrNull,
  emptyToNull,
  knowledgeCategoryAdminSchema,
  knowledgeDocumentAdminSchema,
  knowledgeIdActionSchema,
  knowledgeTagAdminSchema
} from "@/lib/validations/legal-knowledge";

const KNOWLEDGE_PATH = "/admin/hukuk-bilgi-merkezi";
const allowedRoles: Role[] = ["SUPER_ADMIN", "ADMIN", "EDITOR", "LAWYER"];
const editorRoles: Role[] = ["SUPER_ADMIN", "ADMIN", "EDITOR"];
const publisherRoles: Role[] = ["SUPER_ADMIN", "ADMIN"];
const approverRoles: Role[] = ["SUPER_ADMIN", "ADMIN", "LAWYER"];

function toObject(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

function clean(value?: string | null, max = 4000) {
  const text = emptyToNull(value);
  return text ? text.replace(/<[^>]*>/g, " ").trim().slice(0, max) : null;
}

function cleanRequired(value: string, max = 50000) {
  return value.replace(/<[^>]*>/g, " ").trim().slice(0, max);
}

function safeReturnPath(value: string | null | undefined, fallback = `${KNOWLEDGE_PATH}?tab=documents`) {
  const raw = value?.trim();
  if (!raw || !raw.startsWith(KNOWLEDGE_PATH) || raw.startsWith("//")) return fallback;
  return raw;
}

function withMessage(path: string, status: "success" | "error", code: string) {
  return `${path}${path.includes("?") ? "&" : "?"}${status}=${encodeURIComponent(code)}`;
}

function canEditKnowledge(role: Role) {
  return editorRoles.includes(role);
}

function canPublishKnowledge(role: Role) {
  return publisherRoles.includes(role);
}

function canApproveKnowledge(role: Role) {
  return approverRoles.includes(role);
}

async function requireKnowledgeAccess() {
  const session = await auth();
  if (!session) redirect("/giris");
  if (!allowedRoles.includes(session.role)) redirect("/admin?error=forbidden");
  return session;
}

async function requireKnowledgeEditor() {
  const session = await requireKnowledgeAccess();
  if (!canEditKnowledge(session.role)) redirect(`${KNOWLEDGE_PATH}?error=forbidden`);
  return session;
}

async function requireKnowledgePublisher() {
  const session = await requireKnowledgeAccess();
  if (!canPublishKnowledge(session.role)) redirect(`${KNOWLEDGE_PATH}?error=forbidden`);
  return session;
}

async function requireKnowledgeApprover() {
  const session = await requireKnowledgeAccess();
  if (!canApproveKnowledge(session.role)) redirect(`${KNOWLEDGE_PATH}?error=forbidden`);
  return session;
}

async function audit(session: SessionPayload, action: string, entityType: string, entityId?: string | null, metadata?: Record<string, unknown>) {
  await writeAuditLog({ actorId: session.sub, action, entityType, entityId, metadata });
}

function tagIdsFromForm(formData: FormData) {
  return Array.from(new Set(formData.getAll("tagIds").map((value) => String(value)).filter(Boolean)));
}

export async function upsertKnowledgeCategoryAction(formData: FormData) {
  const session = await requireKnowledgeEditor();
  const parsed = knowledgeCategoryAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=categories`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));
  if (parsed.data.id && parsed.data.parentId === parsed.data.id) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const existing = parsed.data.id
      ? await db.knowledgeCategory.findUnique({ where: { id: parsed.data.id }, select: { isPublished: true } })
      : null;
    const category = parsed.data.id
      ? await db.knowledgeCategory.update({
          where: { id: parsed.data.id },
          data: {
            name: cleanRequired(parsed.data.name, 160),
            slug: parsed.data.slug,
            description: clean(parsed.data.description, 1000),
            parentId: emptyToNull(parsed.data.parentId),
            sortOrder: parsed.data.sortOrder,
            isPublished: canPublishKnowledge(session.role) ? parsed.data.isPublished : existing?.isPublished ?? false
          }
        })
      : await db.knowledgeCategory.create({
          data: {
            name: cleanRequired(parsed.data.name, 160),
            slug: parsed.data.slug,
            description: clean(parsed.data.description, 1000),
            parentId: emptyToNull(parsed.data.parentId),
            sortOrder: parsed.data.sortOrder,
            isPublished: canPublishKnowledge(session.role) ? parsed.data.isPublished : false
          }
        });
    await audit(session, parsed.data.id ? "knowledgeCategory.update" : "knowledgeCategory.create", "KnowledgeCategory", category.id);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function archiveKnowledgeCategoryAction(formData: FormData) {
  const session = await requireKnowledgePublisher();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=categories`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  await db.knowledgeCategory.update({
    where: { id: parsed.data.id },
    data: { deletedAt: new Date(), isPublished: false }
  });
  await audit(session, "knowledgeCategory.archive", "KnowledgeCategory", parsed.data.id);
  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "archived"));
}

export async function upsertKnowledgeTagAction(formData: FormData) {
  const session = await requireKnowledgeEditor();
  const parsed = knowledgeTagAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=tags`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const existing = parsed.data.id
      ? await db.knowledgeTag.findUnique({ where: { id: parsed.data.id }, select: { isPublished: true } })
      : null;
    const tag = parsed.data.id
      ? await db.knowledgeTag.update({
          where: { id: parsed.data.id },
          data: {
            name: cleanRequired(parsed.data.name, 120),
            slug: parsed.data.slug,
            description: clean(parsed.data.description, 1000),
            isPublished: canPublishKnowledge(session.role) ? parsed.data.isPublished : existing?.isPublished ?? false
          }
        })
      : await db.knowledgeTag.create({
          data: {
            name: cleanRequired(parsed.data.name, 120),
            slug: parsed.data.slug,
            description: clean(parsed.data.description, 1000),
            isPublished: canPublishKnowledge(session.role) ? parsed.data.isPublished : false
          }
        });
    await audit(session, parsed.data.id ? "knowledgeTag.update" : "knowledgeTag.create", "KnowledgeTag", tag.id);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function archiveKnowledgeTagAction(formData: FormData) {
  const session = await requireKnowledgePublisher();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=tags`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  await db.knowledgeTag.update({
    where: { id: parsed.data.id },
    data: { deletedAt: new Date(), isPublished: false }
  });
  await audit(session, "knowledgeTag.archive", "KnowledgeTag", parsed.data.id);
  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "archived"));
}

export async function upsertKnowledgeDocumentAction(formData: FormData) {
  const session = await requireKnowledgeEditor();
  const parsed = knowledgeDocumentAdminSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  const selectedTagIds = tagIdsFromForm(formData);
  try {
    const document = await db.$transaction(async (tx) => {
      const existing = parsed.data.id
        ? await tx.knowledgeDocument.findUnique({ where: { id: parsed.data.id } })
        : null;
      const isPublisher = canPublishKnowledge(session.role);
      const isPublished = isPublisher ? parsed.data.isPublished : existing?.isPublished ?? false;
      const nextContent = cleanRequired(parsed.data.content, 50000);
      const contentChanged = Boolean(existing && existing.content !== nextContent);
      const approvalReset = !isPublisher && existing
        ? { approvedById: null, approvedAt: null }
        : {};
      const data = {
        categoryId: emptyToNull(parsed.data.categoryId),
        title: cleanRequired(parsed.data.title, 220),
        slug: parsed.data.slug,
        summary: clean(parsed.data.summary, 2500),
        content: nextContent,
        sourceType: parsed.data.sourceType as KnowledgeSourceType,
        sourceName: clean(parsed.data.sourceName, 200),
        sourceUrl: clean(parsed.data.sourceUrl, 500),
        sourceDate: dateOrNull(parsed.data.sourceDate),
        authority: clean(parsed.data.authority, 200),
        language: cleanRequired(parsed.data.language, 12),
        version: cleanRequired(parsed.data.version, 40),
        confidenceScore: parsed.data.confidenceScore,
        aiUsable: parsed.data.aiUsable,
        seoUsable: parsed.data.seoUsable,
        assistantUsable: parsed.data.assistantUsable,
        ragUsable: parsed.data.ragUsable,
        isPublished,
        embeddingStatus: contentChanged ? KNOWLEDGE_EMBEDDING_STATUS.NOT_STARTED : parsed.data.embeddingStatus,
        indexStatus: contentChanged ? KNOWLEDGE_INDEX_STATUS.STALE : parsed.data.indexStatus,
        tokenCount: parsed.data.tokenCount,
        chunkCount: parsed.data.chunkCount,
        lastIndexedAt: dateOrNull(parsed.data.lastIndexedAt),
        ...approvalReset
      };

      const saved = existing
        ? await updateDocumentWithRevision(tx, existing, data, session.sub)
        : await tx.knowledgeDocument.create({ data: { ...data, createdById: session.sub } });

      await tx.knowledgeDocumentTag.deleteMany({ where: { documentId: saved.id } });
      if (selectedTagIds.length) {
        await tx.knowledgeDocumentTag.createMany({
          data: selectedTagIds.map((tagId) => ({ documentId: saved.id, tagId }))
        });
      }

      return saved;
    });
    await audit(session, parsed.data.id ? "knowledgeDocument.update" : "knowledgeDocument.create", "KnowledgeDocument", document.id, {
      sourceType: document.sourceType,
      isPublished: document.isPublished
    });
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", parsed.data.id ? "updated" : "created"));
}

export async function previewKnowledgeDocumentChunksAction(formData: FormData) {
  const session = await requireKnowledgeAccess();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    const chunks = await previewDocumentChunks(parsed.data.id);
    await audit(session, "knowledge.index.previewed", "KnowledgeDocument", parsed.data.id, {
      chunkCount: chunks.length,
      tokenCount: chunks.reduce((sum, chunk) => sum + chunk.tokenCount, 0)
    });
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  redirect(withMessage(`${KNOWLEDGE_PATH}?tab=documents&preview=${encodeURIComponent(parsed.data.id)}`, "success", "preview"));
}

export async function indexKnowledgeDocumentAction(formData: FormData) {
  const session = await requireKnowledgePublisher();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    await runIndexKnowledgeDocument(parsed.data.id, session.sub);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "status"));
}

export async function reindexKnowledgeDocumentAction(formData: FormData) {
  const session = await requireKnowledgePublisher();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    await runReindexKnowledgeDocument(parsed.data.id, session.sub);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "status"));
}

export async function removeKnowledgeDocumentIndexAction(formData: FormData) {
  const session = await requireKnowledgePublisher();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  try {
    await removeDocumentFromIndex(parsed.data.id, session.sub);
  } catch {
    redirect(withMessage(returnPath, "error", "save"));
  }

  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "status"));
}

export async function approveKnowledgeDocumentAction(formData: FormData) {
  const session = await requireKnowledgeApprover();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  await db.knowledgeDocument.update({
    where: { id: parsed.data.id },
    data: {
      approvedById: session.sub,
      approvedAt: new Date()
    }
  });
  await audit(session, "knowledgeDocument.approve", "KnowledgeDocument", parsed.data.id);
  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "status"));
}

export async function archiveKnowledgeDocumentAction(formData: FormData) {
  const session = await requireKnowledgePublisher();
  const parsed = knowledgeIdActionSchema.safeParse(toObject(formData));
  const returnPath = safeReturnPath(String(formData.get("returnPath") ?? ""), `${KNOWLEDGE_PATH}?tab=documents`);
  if (!parsed.success) redirect(withMessage(returnPath, "error", "validation"));

  await db.knowledgeDocument.update({
    where: { id: parsed.data.id },
    data: {
      deletedAt: new Date(),
      isPublished: false
    }
  });
  await audit(session, "knowledgeDocument.archive", "KnowledgeDocument", parsed.data.id);
  revalidatePath(KNOWLEDGE_PATH);
  redirect(withMessage(returnPath, "success", "archived"));
}

async function updateDocumentWithRevision(
  tx: Prisma.TransactionClient,
  existing: KnowledgeDocument,
  data: Prisma.KnowledgeDocumentUncheckedUpdateInput,
  changedById: string
) {
  const revisionNumber = await tx.knowledgeRevision.count({ where: { documentId: existing.id } });
  await tx.knowledgeRevision.create({
    data: {
      documentId: existing.id,
      revisionNumber: revisionNumber + 1,
      title: existing.title,
      slug: existing.slug,
      summary: existing.summary,
      content: existing.content,
      sourceType: existing.sourceType,
      sourceName: existing.sourceName,
      sourceUrl: existing.sourceUrl,
      sourceDate: existing.sourceDate,
      authority: existing.authority,
      language: existing.language,
      version: existing.version,
      confidenceScore: existing.confidenceScore,
      aiUsable: existing.aiUsable,
      seoUsable: existing.seoUsable,
      assistantUsable: existing.assistantUsable,
      ragUsable: existing.ragUsable,
      isPublished: existing.isPublished,
      changedById
    }
  });
  return tx.knowledgeDocument.update({ where: { id: existing.id }, data });
}
