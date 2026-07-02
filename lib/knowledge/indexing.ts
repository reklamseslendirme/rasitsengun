import "server-only";

import { db } from "@/lib/db/prisma";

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

function mockEmbedding(content: string) {
  const seed = Array.from(content.slice(0, 64)).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return Array.from({ length: 8 }, (_, index) => Number((((seed + index * 31) % 100) / 100).toFixed(2)));
}
