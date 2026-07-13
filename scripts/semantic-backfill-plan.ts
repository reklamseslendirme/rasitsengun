import assert from "node:assert/strict";
import { planSemanticBackfill, type ExistingSemanticEmbeddingSummary } from "../lib/ai/semantic-backfill-plan";
import {
  SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
  semanticContentHash
} from "../lib/ai/semantic-content-hash";
import { ragQualityCandidates } from "../tests/fixtures/rag-quality-corpus";

function main() {
  const eligible = ragQualityCandidates.filter((candidate) =>
    candidate.isActive &&
    !candidate.deletedAt &&
    candidate.isPublished &&
    candidate.aiUsable &&
    candidate.assistantUsable &&
    candidate.ragUsable &&
    candidate.indexStatus === "INDEXED"
  );
  const existingEmbeddings = demoExistingEmbeddings(eligible);
  const plan = planSemanticBackfill({
    candidates: ragQualityCandidates,
    existingEmbeddings,
    config: {
      provider: "openai",
      model: "text-embedding-3-small",
      dimension: 1536,
      batchSize: 8
    }
  });

  assert.equal(plan.dryRun, true);
  assert.equal(plan.writesPlanned, false);
  assert.equal(plan.providerCallsPlanned, false);
  assert.equal(plan.provider, "openai");
  assert.equal(plan.model, "text-embedding-3-small");
  assert.equal(plan.dimension, 1536);
  assert.equal(plan.embeddingFormatVersion, SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION);
  assert.ok(plan.totalEligibleChunks > 0);
  assert.ok(plan.missingChunks > 0);
  assert.ok(plan.staleChunks > 0);
  assert.ok(plan.readyChunks > 0);
  assert.ok(plan.estimatedBatchCount > 0);
  assert.ok(plan.resumeCursor);

  console.log("Semantic Backfill Dry-Run Plan");
  console.log("===============================");
  console.log(`Dry run: ${plan.dryRun}`);
  console.log(`Provider/model/dimension: ${plan.provider} / ${plan.model} / ${plan.dimension}`);
  console.log(`Embedding format: ${plan.embeddingFormatVersion}`);
  console.log(`Total eligible chunks: ${plan.totalEligibleChunks}`);
  console.log(`Missing chunks: ${plan.missingChunks}`);
  console.log(`Stale chunks: ${plan.staleChunks}`);
  console.log(`Ready chunks: ${plan.readyChunks}`);
  console.log(`Skipped chunks: ${plan.skippedChunks}`);
  console.log(`Selected batch size: ${plan.selectedBatchSize}`);
  console.log(`Estimated batch count: ${plan.estimatedBatchCount}`);
  console.log(`Estimated characters: ${plan.estimatedCharacters}`);
  console.log(`Estimated tokens: ${plan.estimatedTokens}`);
  console.log(`Resume cursor: ${plan.resumeCursor ?? "-"}`);
  console.log(`Idempotency key: ${plan.idempotencyKeyFields.join(" + ")}`);
  console.log(`Cost estimate: ${plan.costEstimate}`);
  console.log(`Writes planned: ${plan.writesPlanned}`);
  console.log(`Provider calls planned: ${plan.providerCallsPlanned}`);
}

function demoExistingEmbeddings(candidates: typeof ragQualityCandidates): ExistingSemanticEmbeddingSummary[] {
  const [ready, stale] = candidates;
  assert.ok(ready);
  assert.ok(stale);

  const readyContentHash = semanticContentHash({
    title: ready.title,
    heading: ready.heading,
    content: ready.content,
    formatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION
  });

  return [
    {
      chunkId: ready.chunkId,
      provider: "openai",
      model: "text-embedding-3-small",
      dimension: 1536,
      contentHash: readyContentHash,
      chunkContentHash: ready.contentHash ?? readyContentHash,
      status: "READY"
    },
    {
      chunkId: stale.chunkId,
      provider: "openai",
      model: "text-embedding-3-small",
      dimension: 1536,
      contentHash: "old-semantic-content-hash",
      chunkContentHash: "old-chunk-content-hash",
      status: "READY"
    }
  ];
}

main();
