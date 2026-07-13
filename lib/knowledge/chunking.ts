import "server-only";

import { createHash } from "node:crypto";
import type { KnowledgeSourceType } from "@prisma/client";

const TARGET_CHARS = 900;
const MAX_CHARS = 1500;
const MIN_TRAILING_CHARS = 280;

export type KnowledgeChunkPreview = {
  chunkIndex: number;
  heading: string | null;
  content: string;
  contentHash: string;
  tokenCount: number;
  characterCount: number;
  startOffset: number | null;
  endOffset: number | null;
  confidenceScore: number;
  sourceType: KnowledgeSourceType;
};

type ChunkInput = {
  content: string;
  sourceType: KnowledgeSourceType;
  confidenceScore: number;
};

type TextUnit = {
  heading: string | null;
  content: string;
  startOffset: number | null;
  endOffset: number | null;
};

export function buildKnowledgeDocumentChunks(input: ChunkInput): KnowledgeChunkPreview[] {
  const normalized = sanitizeKnowledgeContent(input.content);
  if (!normalized) return [];

  const units = splitIntoUnits(normalized);
  const chunks = compactTrailingChunk(packUnits(units));

  return chunks.map((chunk, index) => {
    const content = chunk.content.trim();
    return {
      chunkIndex: index,
      heading: chunk.heading,
      content,
      contentHash: stableChunkHash(chunk.heading, content),
      tokenCount: estimateKnowledgeTokenCount(content),
      characterCount: content.length,
      startOffset: chunk.startOffset,
      endOffset: chunk.endOffset,
      confidenceScore: input.confidenceScore,
      sourceType: input.sourceType
    };
  });
}

export function sanitizeKnowledgeContent(input: string) {
  return decodeHtmlEntities(input)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|h1|h2|h3|h4|h5|h6)>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function estimateKnowledgeTokenCount(content: string) {
  const trimmed = content.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const characters = trimmed.replace(/\s+/g, "").length;
  // Approximation for Turkish legal text without external tokenizer: words plus punctuation/affix overhead.
  return Math.max(1, Math.ceil(Math.max(words * 1.25, characters / 5.5)));
}

function splitIntoUnits(content: string) {
  const blocks = content.split(/\n{2,}/);
  const units: TextUnit[] = [];
  let cursor = 0;
  let currentHeading: string | null = null;

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    const blockStart = content.indexOf(rawBlock, cursor);
    cursor = blockStart >= 0 ? blockStart + rawBlock.length : cursor + rawBlock.length;
    if (!block) continue;

    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const firstLine = lines[0] ?? "";
    const heading = firstLine.match(/^(#{1,3})\s+(.+)$/);

    if (heading) {
      currentHeading = heading[2].trim();
      const rest = lines.slice(1).join(" ").trim();
      if (!rest) continue;
      pushLongText(units, {
        heading: currentHeading,
        content: rest,
        startOffset: blockStart >= 0 ? blockStart + firstLine.length : null,
        endOffset: blockStart >= 0 ? blockStart + rawBlock.length : null
      });
      continue;
    }

    pushLongText(units, {
      heading: currentHeading,
      content: lines.join(" "),
      startOffset: blockStart >= 0 ? blockStart : null,
      endOffset: blockStart >= 0 ? blockStart + rawBlock.length : null
    });
  }

  return units;
}

function pushLongText(units: TextUnit[], unit: TextUnit) {
  if (unit.content.length <= MAX_CHARS) {
    units.push(unit);
    return;
  }

  const parts = splitLongText(unit.content);
  let consumed = 0;
  for (const part of parts) {
    const localStart = unit.content.indexOf(part, consumed);
    consumed = localStart >= 0 ? localStart + part.length : consumed + part.length;
    units.push({
      heading: unit.heading,
      content: part,
      startOffset: unit.startOffset === null || localStart < 0 ? unit.startOffset : unit.startOffset + localStart,
      endOffset: unit.startOffset === null || localStart < 0 ? unit.endOffset : unit.startOffset + localStart + part.length
    });
  }
}

function splitLongText(text: string) {
  const sentences = text.match(/[^.!?\u2026]+[.!?\u2026]+|[^.!?\u2026]+$/g)?.map((sentence) => sentence.trim()).filter(Boolean) ?? [text];
  const parts: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (sentence.length > MAX_CHARS) {
      if (current) {
        parts.push(current.trim());
        current = "";
      }
      parts.push(...splitByWords(sentence));
      continue;
    }

    const next = current ? `${current} ${sentence}` : sentence;
    if (next.length > MAX_CHARS && current) {
      parts.push(current.trim());
      current = sentence;
    } else {
      current = next;
    }
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitByWords(text: string) {
  const parts: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > MAX_CHARS && current) {
      parts.push(current.trim());
      current = word;
    } else {
      current = next;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function packUnits(units: TextUnit[]) {
  const chunks: TextUnit[] = [];
  let current: TextUnit | null = null;

  for (const unit of units) {
    if (!current) {
      current = { ...unit };
      continue;
    }

    const sameHeading = current.heading === unit.heading;
    const nextContent: string = `${current.content}\n\n${unit.content}`;
    if (sameHeading && nextContent.length <= MAX_CHARS && current.content.length < TARGET_CHARS) {
      current = {
        heading: current.heading,
        content: nextContent,
        startOffset: current.startOffset,
        endOffset: unit.endOffset
      };
      continue;
    }

    chunks.push(current);
    current = { ...unit };
  }

  if (current) chunks.push(current);
  return chunks;
}

function compactTrailingChunk(chunks: TextUnit[]) {
  if (chunks.length < 2) return chunks;
  const last = chunks[chunks.length - 1];
  const previous = chunks[chunks.length - 2];
  const mergedContent = `${previous.content}\n\n${last.content}`;

  if (last.content.length < MIN_TRAILING_CHARS && mergedContent.length <= MAX_CHARS) {
    return [
      ...chunks.slice(0, -2),
      {
        heading: previous.heading,
        content: mergedContent,
        startOffset: previous.startOffset,
        endOffset: last.endOffset
      }
    ];
  }

  return chunks;
}

function stableChunkHash(heading: string | null, content: string) {
  return createHash("sha256").update(`${heading ?? ""}\n${content}`, "utf8").digest("hex");
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}
