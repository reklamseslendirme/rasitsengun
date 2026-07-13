import "server-only";

import type { KnowledgeDocument, KnowledgeChunk, Prisma } from "@prisma/client";
import { db } from "@/lib/db/prisma";
import { buildKnowledgeDocumentChunks, type KnowledgeChunkPreview } from "@/lib/knowledge/chunking";
import { writeAuditLog } from "@/lib/security/audit";

export const KNOWLEDGE_INDEX_STATUS = {
  NOT_INDEXED: "NOT_INDEXED",
  INDEXING: "INDEXING",
  INDEXED: "INDEXED",
  FAILED: "FAILED",
  STALE: "STALE"
} as const;

export const KNOWLEDGE_EMBEDDING_STATUS = {
  NOT_STARTED: "NOT_STARTED",
  PENDING: "PENDING"
} as const;

export type KnowledgeIndexResult = {
  documentId: string;
  chunkCount: number;
  tokenCount: number;
  indexStatus: string;
};

class KnowledgeIndexingError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function markKnowledgeSourceIndexed(sourceId: string) {
  const chunks = await db.knowledgeChunk.findMany({
    where: { sourceId },
    select: { id: true, content: true }
  });

  await Promise.all(
    chunks.map((chunk) =>
      db.knowledgeChunk.update({
        where: { id: chunk.id },
        data: {
          tokenCount: estimateTokenCount(chunk.content),
          embeddingMock: mockEmbedding(chunk.content)
        }
      })
    )
  );

  return db.knowledgeSource.update({
    where: { id: sourceId },
    data: {
      indexedAt: new Date(),
      chunkCount: chunks.length
    }
  });
}

export function estimateTokenCount(content: string) {
  return Math.max(1, Math.ceil(content.trim().split(/\s+/).length * 1.25));
}

export async function previewDocumentChunks(documentId: string) {
  const document = await readKnowledgeDocument(documentId);
  return uniqueChunks(buildKnowledgeDocumentChunks({
    content: document.content,
    sourceType: document.sourceType,
    confidenceScore: document.confidenceScore
  }));
}

export async function indexKnowledgeDocument(documentId: string, actorId: string) {
  return applyDocumentIndex(documentId, actorId, "knowledge.index.created");
}

export async function reindexKnowledgeDocument(documentId: string, actorId: string) {
  return applyDocumentIndex(documentId, actorId, "knowledge.index.rebuilt");
}

export async function removeDocumentFromIndex(documentId: string, actorId: string): Promise<KnowledgeIndexResult> {
  try {
    const document = await readKnowledgeDocument(documentId);
    await db.$transaction(async (tx) => {
      await tx.knowledgeChunk.updateMany({
        where: { knowledgeDocumentId: document.id, isActive: true },
        data: { isActive: false }
      });
      await tx.knowledgeDocument.update({
        where: { id: document.id },
        data: {
          chunkCount: 0,
          tokenCount: 0,
          indexStatus: KNOWLEDGE_INDEX_STATUS.NOT_INDEXED,
          embeddingStatus: KNOWLEDGE_EMBEDDING_STATUS.NOT_STARTED,
          lastIndexedAt: null
        }
      });
    });
    await writeKnowledgeIndexAudit(actorId, "knowledge.index.removed", document.id, { chunkCount: document.chunkCount });
    return {
      documentId: document.id,
      chunkCount: 0,
      tokenCount: 0,
      indexStatus: KNOWLEDGE_INDEX_STATUS.NOT_INDEXED
    };
  } catch (error) {
    await markIndexFailed(documentId, actorId, error);
    throw error;
  }
}

async function applyDocumentIndex(documentId: string, actorId: string, auditAction: "knowledge.index.created" | "knowledge.index.rebuilt"): Promise<KnowledgeIndexResult> {
  try {
    const document = await readKnowledgeDocument(documentId);
    assertDocumentIndexable(document);
    const chunks = uniqueChunks(buildKnowledgeDocumentChunks({
      content: document.content,
      sourceType: document.sourceType,
      confidenceScore: document.confidenceScore
    }));

    if (!chunks.length) {
      throw new KnowledgeIndexingError("empty_content", "Document content did not produce chunks.");
    }

    await db.knowledgeDocument.update({
      where: { id: document.id },
      data: { indexStatus: KNOWLEDGE_INDEX_STATUS.INDEXING }
    });

    const result = await db.$transaction(async (tx) => persistDocumentChunks(tx, document, chunks));
    await writeKnowledgeIndexAudit(actorId, auditAction, document.id, {
      chunkCount: result.chunkCount,
      tokenCount: result.tokenCount
    });
    return result;
  } catch (error) {
    await markIndexFailed(documentId, actorId, error);
    throw error;
  }
}

async function persistDocumentChunks(tx: Prisma.TransactionClient, document: KnowledgeDocument, chunks: KnowledgeChunkPreview[]) {
  const existingChunks = await tx.knowledgeChunk.findMany({
    where: { knowledgeDocumentId: document.id }
  });
  const existingByHash = new Map(existingChunks.map((chunk) => [chunk.contentHash, chunk]));
  const activeHashes = new Set<string>();

  for (const chunk of chunks) {
    activeHashes.add(chunk.contentHash);
    const existing = existingByHash.get(chunk.contentHash);
    if (existing) {
      if (shouldUpdateChunk(existing, chunk)) {
        await tx.knowledgeChunk.update({
          where: { id: existing.id },
          data: chunkData(chunk, true)
        });
      }
    } else {
      await tx.knowledgeChunk.create({
        data: {
          knowledgeDocumentId: document.id,
          sourceId: null,
          revisionId: null,
          title: chunk.heading,
          ...chunkData(chunk, true)
        }
      });
    }
  }

  await tx.knowledgeChunk.updateMany({
    where: {
      knowledgeDocumentId: document.id,
      isActive: true,
      contentHash: { notIn: Array.from(activeHashes) }
    },
    data: { isActive: false }
  });

  const tokenCount = chunks.reduce((sum, chunk) => sum + chunk.tokenCount, 0);
  await tx.knowledgeDocument.update({
    where: { id: document.id },
    data: {
      chunkCount: chunks.length,
      tokenCount,
      indexStatus: KNOWLEDGE_INDEX_STATUS.INDEXED,
      embeddingStatus: KNOWLEDGE_EMBEDDING_STATUS.PENDING,
      lastIndexedAt: new Date()
    }
  });

  return {
    documentId: document.id,
    chunkCount: chunks.length,
    tokenCount,
    indexStatus: KNOWLEDGE_INDEX_STATUS.INDEXED
  };
}

function chunkData(chunk: KnowledgeChunkPreview, isActive: boolean) {
  return {
    heading: chunk.heading,
    content: chunk.content,
    contentHash: chunk.contentHash,
    order: chunk.chunkIndex,
    chunkIndex: chunk.chunkIndex,
    tokenCount: chunk.tokenCount,
    characterCount: chunk.characterCount,
    startOffset: chunk.startOffset,
    endOffset: chunk.endOffset,
    confidenceScore: chunk.confidenceScore,
    sourceType: chunk.sourceType,
    embeddingStatus: KNOWLEDGE_EMBEDDING_STATUS.NOT_STARTED,
    isActive
  };
}

function shouldUpdateChunk(existing: KnowledgeChunk, next: KnowledgeChunkPreview) {
  return existing.chunkIndex !== next.chunkIndex ||
    existing.heading !== next.heading ||
    existing.content !== next.content ||
    existing.tokenCount !== next.tokenCount ||
    existing.characterCount !== next.characterCount ||
    existing.startOffset !== next.startOffset ||
    existing.endOffset !== next.endOffset ||
    existing.confidenceScore !== next.confidenceScore ||
    existing.sourceType !== next.sourceType ||
    existing.embeddingStatus !== KNOWLEDGE_EMBEDDING_STATUS.NOT_STARTED ||
    !existing.isActive;
}

function uniqueChunks(chunks: KnowledgeChunkPreview[]) {
  const seen = new Set<string>();
  const unique: KnowledgeChunkPreview[] = [];
  for (const chunk of chunks) {
    if (seen.has(chunk.contentHash)) continue;
    seen.add(chunk.contentHash);
    unique.push({ ...chunk, chunkIndex: unique.length });
  }
  return unique;
}

async function readKnowledgeDocument(documentId: string) {
  const document = await db.knowledgeDocument.findUnique({ where: { id: documentId } });
  if (!document || document.deletedAt) {
    throw new KnowledgeIndexingError("not_found", "Knowledge document was not found.");
  }
  return document;
}

function assertDocumentIndexable(document: KnowledgeDocument) {
  if (!document.isPublished || !document.ragUsable || !document.aiUsable) {
    throw new KnowledgeIndexingError("not_indexable", "Document must be published, RAG usable and AI usable before indexing.");
  }
}

async function markIndexFailed(documentId: string, actorId: string, error: unknown) {
  const code = error instanceof KnowledgeIndexingError ? error.code : "index_failed";
  try {
    await db.knowledgeDocument.update({
      where: { id: documentId },
      data: { indexStatus: KNOWLEDGE_INDEX_STATUS.FAILED }
    });
  } catch {
    // Failure state should not hide the original error.
  }
  await writeKnowledgeIndexAudit(actorId, "knowledge.index.failed", documentId, { code });
}

async function writeKnowledgeIndexAudit(actorId: string, action: string, documentId: string, metadata?: Record<string, unknown>) {
  await writeAuditLog({
    actorId,
    action,
    entityType: "KnowledgeDocument",
    entityId: documentId,
    metadata
  });
}

function mockEmbedding(content: string) {
  const seed = Array.from(content.slice(0, 64)).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return Array.from({ length: 8 }, (_, index) => Number((((seed + index * 31) % 100) / 100).toFixed(2)));
}
