import { createHash } from "node:crypto";

export const SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION = "semantic-v1";

export type SemanticContentHashInput = {
  title?: string | null;
  heading?: string | null;
  content: string;
  formatVersion?: string;
};

export function buildSemanticEmbeddingText(input: Omit<SemanticContentHashInput, "formatVersion">) {
  return [
    input.title ? `Title: ${normalizeEmbeddingText(input.title)}` : null,
    input.heading ? `Heading: ${normalizeEmbeddingText(input.heading)}` : null,
    `Content: ${normalizeEmbeddingText(input.content)}`
  ].filter(Boolean).join("\n");
}

export function semanticContentHash(input: SemanticContentHashInput) {
  const formatVersion = input.formatVersion ?? SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION;
  const embeddingText = buildSemanticEmbeddingText(input);
  return createHash("sha256")
    .update(`${formatVersion}\n${embeddingText}`, "utf8")
    .digest("hex");
}

export function semanticEmbeddingIdempotencyKey(input: {
  chunkId: string;
  provider: string;
  model: string;
  contentHash: string;
}) {
  return [input.chunkId, input.provider, input.model, input.contentHash].join(":");
}

function normalizeEmbeddingText(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}
