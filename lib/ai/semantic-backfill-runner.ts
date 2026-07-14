import { createHash } from "node:crypto";
import {
  buildSemanticEmbeddingText,
  SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
  semanticContentHash
} from "@/lib/ai/semantic-content-hash";
import type { EmbeddingResult } from "@/lib/ai/embedding-provider";
import { safeEmbeddingErrorCategory } from "@/lib/ai/embedding-provider";
import {
  SEMANTIC_EMBEDDING_STATUS,
  type SemanticEmbeddingState,
  type SemanticEmbeddingUpsertInput,
  type SemanticStoreReadiness
} from "@/lib/ai/semantic-store";
import { validateVector } from "@/lib/ai/vector-utils";

export const SEMANTIC_BACKFILL_DEFAULTS = {
  executionMode: "plan",
  batchSize: 4,
  maxItems: 100,
  maxRetries: 2,
  embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION
} as const;

export type SemanticBackfillExecutionMode = "plan" | "mock_write" | "provider_write";
export type SemanticBackfillItemStatus =
  | "ready"
  | "missing"
  | "stale"
  | "skipped"
  | "processing"
  | "succeeded"
  | "failed"
  | "retryable"
  | "aborted";

export type SemanticBackfillSkipReason =
  | "inactive"
  | "deleted"
  | "unpublished"
  | "ai_disabled"
  | "assistant_disabled"
  | "rag_disabled"
  | "not_indexed"
  | "empty_content"
  | "already_ready";

export type SemanticBackfillCandidate = {
  chunkId: string;
  documentId: string;
  title: string;
  heading: string | null;
  content: string;
  contentHash?: string | null;
  isActive: boolean;
  isPublished: boolean;
  aiUsable: boolean;
  assistantUsable: boolean;
  ragUsable: boolean;
  indexStatus: string;
  deletedAt: string | null;
};

export type SemanticBackfillCursor = {
  version: 1;
  lastChunkId: string | null;
  batchNumber: number;
  succeededCount: number;
  failedCount: number;
  retryChunkIds: string[];
  provider: string;
  model: string;
  dimension: number;
  embeddingFormatVersion: string;
};

export type SemanticBackfillSource = {
  listCandidates(input: { afterChunkId: string | null; limit: number }): Promise<SemanticBackfillCandidate[]>;
  getCandidatesByIds?(chunkIds: string[]): Promise<SemanticBackfillCandidate[]>;
};

export type SemanticBackfillEmbeddingProvider = {
  readonly name: string;
  readonly model: string;
  readonly dimension: number;
  readonly usageMode: string;
  readiness(): { ready: boolean; reason?: string };
  embedBatch(texts: string[]): Promise<EmbeddingResult[]>;
};

export type SemanticBackfillStore = {
  readiness(): Promise<SemanticStoreReadiness> | SemanticStoreReadiness;
  getEmbeddingState(input: {
    chunkId: string;
    provider: string;
    model: string;
    contentHash: string;
    chunkContentHash?: string;
  }): Promise<SemanticEmbeddingState | null>;
  getLatestEmbeddingState(input: {
    chunkId: string;
    provider: string;
    model: string;
  }): Promise<SemanticEmbeddingState | null>;
  upsertEmbedding(input: SemanticEmbeddingUpsertInput): Promise<void>;
};

export type SemanticBackfillProgressEvent = {
  event: "batch_started" | "batch_completed" | "item" | "aborted";
  batchNumber: number;
  chunkId?: string;
  status?: SemanticBackfillItemStatus;
  category?: string;
};

export type SemanticBackfillProviderWriteReadiness = {
  enabled: boolean;
  providerConfigured: boolean;
  postgresSemanticStoreReady: boolean;
  presentationMode: boolean;
  target: "staging" | "production" | null;
  explicitApproval: boolean;
  costLimitConfigured: boolean;
};

export type SemanticBackfillConfig = {
  executionMode?: SemanticBackfillExecutionMode;
  provider: string;
  model: string;
  dimension: number;
  batchSize?: number;
  maxItems?: number;
  maxRetries?: number;
  embeddingFormatVersion?: string;
  presentationMode?: boolean;
  retrievalMode?: "lexical" | "hybrid_shadow" | "hybrid_active";
  allowMockWrite?: boolean;
  providerWriteReadiness?: SemanticBackfillProviderWriteReadiness;
};

export type SemanticBackfillItemResult = {
  chunkId: string;
  status: SemanticBackfillItemStatus;
  initialStatus: "ready" | "missing" | "stale" | "skipped";
  category: string;
  attempts: number;
};

export type SemanticBackfillReport = {
  executionMode: SemanticBackfillExecutionMode;
  provider: string;
  model: string;
  dimension: number;
  eligible: number;
  skipped: number;
  ready: number;
  missing: number;
  stale: number;
  attempted: number;
  succeeded: number;
  failed: number;
  retried: number;
  providerBatchCount: number;
  storeWriteCount: number;
  resumeCursor: SemanticBackfillCursor;
  aborted: boolean;
  durationMs: number;
  estimatedCharacters: number;
  estimatedTokens: number;
  cost: "not_calculated";
  writesPerformed: boolean;
  providerCallsPerformed: boolean;
  items: SemanticBackfillItemResult[];
};

export type SemanticBackfillDependencies = {
  source: SemanticBackfillSource;
  provider: SemanticBackfillEmbeddingProvider;
  store: SemanticBackfillStore;
  now?: () => number;
  onProgress?: (event: SemanticBackfillProgressEvent) => void;
  abortSignal?: AbortSignal;
};

type PreparedItem = {
  candidate: SemanticBackfillCandidate;
  embeddingText: string;
  semanticHash: string;
  chunkContentHash: string;
  initialStatus: "ready" | "missing" | "stale" | "skipped";
  category: string;
};

export class SemanticBackfillSafetyError extends Error {
  constructor(readonly category: string) {
    super(`Semantic backfill safety check failed: ${category}`);
    this.name = "SemanticBackfillSafetyError";
  }
}

export class SemanticBackfillOperationError extends Error {
  constructor(readonly category: string, readonly retryable: boolean) {
    super(`Semantic backfill operation failed: ${category}`);
    this.name = "SemanticBackfillOperationError";
  }
}

export function assertDisposableSemanticBackfillDatabaseUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new SemanticBackfillSafetyError("invalid_database_url");
  }
  const safe = /^postgres(?:ql)?:$/.test(parsed.protocol) &&
    parsed.hostname === "127.0.0.1" &&
    parsed.pathname === "/rasit_pgvector_test" &&
    parsed.searchParams.get("schema") === "public";
  if (!safe) throw new SemanticBackfillSafetyError("remote_or_non_disposable_database_rejected");
  return parsed;
}

export async function runSemanticBackfill(input: {
  config: SemanticBackfillConfig;
  dependencies: SemanticBackfillDependencies;
  cursor?: SemanticBackfillCursor | null;
}): Promise<SemanticBackfillReport> {
  const startedAt = (input.dependencies.now ?? Date.now)();
  const settings = normalizeConfig(input.config);
  assertExecutionSafety(settings, input.dependencies.provider);
  const cursor = normalizeCursor(input.cursor, settings);
  const report = createReport(settings, cursor);

  if (settings.executionMode !== "plan" && settings.retrievalMode === "lexical") {
    report.aborted = true;
    report.items.push({ chunkId: "-", status: "aborted", initialStatus: "skipped", category: "lexical_mode", attempts: 0 });
    return finalizeReport(report, startedAt, input.dependencies.now);
  }

  if (settings.executionMode !== "plan") {
    const storeReadiness = await input.dependencies.store.readiness();
    if (!storeReadiness.available) {
      report.aborted = true;
      report.items.push({ chunkId: "-", status: "aborted", initialStatus: "skipped", category: `store_${storeReadiness.reason}`, attempts: 0 });
      return finalizeReport(report, startedAt, input.dependencies.now);
    }
    const providerReadiness = input.dependencies.provider.readiness();
    if (!providerReadiness.ready) {
      report.aborted = true;
      report.items.push({ chunkId: "-", status: "aborted", initialStatus: "skipped", category: `provider_${providerReadiness.reason ?? "not_ready"}`, attempts: 0 });
      return finalizeReport(report, startedAt, input.dependencies.now);
    }
  }

  let processedCount = 0;
  let pendingRetryIds = [...cursor.retryChunkIds];
  let afterChunkId = cursor.lastChunkId;

  while (processedCount < settings.maxItems) {
    if (input.dependencies.abortSignal?.aborted) {
      report.aborted = true;
      input.dependencies.onProgress?.({ event: "aborted", batchNumber: report.resumeCursor.batchNumber });
      break;
    }

    const remaining = settings.maxItems - processedCount;
    const requested = Math.min(settings.batchSize, remaining);
    let candidates: SemanticBackfillCandidate[];
    const processingRetryBatch = pendingRetryIds.length > 0;
    if (processingRetryBatch) {
      if (!input.dependencies.source.getCandidatesByIds) {
        throw new SemanticBackfillSafetyError("resume_source_missing_get_by_ids");
      }
      const retrySlice = pendingRetryIds.slice(0, requested);
      candidates = await input.dependencies.source.getCandidatesByIds(retrySlice);
      const found = new Set(candidates.map((candidate) => candidate.chunkId));
      pendingRetryIds = pendingRetryIds.filter((chunkId) => !found.has(chunkId));
    } else {
      candidates = await input.dependencies.source.listCandidates({ afterChunkId, limit: requested });
    }

    candidates = [...candidates].sort((left, right) => left.chunkId.localeCompare(right.chunkId));
    if (!candidates.length) break;

    report.resumeCursor.batchNumber += 1;
    const batchNumber = report.resumeCursor.batchNumber;
    input.dependencies.onProgress?.({ event: "batch_started", batchNumber });
    const prepared = await Promise.all(candidates.map((candidate) => prepareItem(candidate, settings, input.dependencies.store)));
    const completed = await processBatch(prepared, settings, input.dependencies, report);
    processedCount += completed.processed;
    afterChunkId = completed.lastChunkId ?? afterChunkId;
    if (afterChunkId) report.resumeCursor.lastChunkId = afterChunkId;
    report.resumeCursor.retryChunkIds = uniqueSorted([...pendingRetryIds, ...completed.retryChunkIds]);
    input.dependencies.onProgress?.({ event: "batch_completed", batchNumber });

    if (completed.aborted) {
      report.aborted = true;
      break;
    }
    if (candidates.length < requested && !processingRetryBatch && !pendingRetryIds.length) break;
  }

  report.resumeCursor.succeededCount = cursor.succeededCount + report.succeeded;
  report.resumeCursor.failedCount = cursor.failedCount + report.failed;
  return finalizeReport(report, startedAt, input.dependencies.now);
}

function normalizeConfig(config: SemanticBackfillConfig) {
  const executionMode = config.executionMode ?? SEMANTIC_BACKFILL_DEFAULTS.executionMode;
  const batchSize = boundedInteger(config.batchSize, SEMANTIC_BACKFILL_DEFAULTS.batchSize, 1, 128);
  const maxItems = boundedInteger(config.maxItems, SEMANTIC_BACKFILL_DEFAULTS.maxItems, 1, 100_000);
  const maxRetries = boundedInteger(config.maxRetries, SEMANTIC_BACKFILL_DEFAULTS.maxRetries, 0, 8);
  if (!config.provider.trim() || !config.model.trim()) throw new SemanticBackfillSafetyError("provider_or_model_missing");
  if (!Number.isInteger(config.dimension) || config.dimension < 1 || config.dimension > 4096) {
    throw new SemanticBackfillSafetyError("invalid_dimension");
  }
  return {
    ...config,
    executionMode,
    batchSize,
    maxItems,
    maxRetries,
    embeddingFormatVersion: config.embeddingFormatVersion ?? SEMANTIC_BACKFILL_DEFAULTS.embeddingFormatVersion,
    presentationMode: Boolean(config.presentationMode),
    retrievalMode: config.retrievalMode ?? "hybrid_shadow"
  };
}

function assertExecutionSafety(
  config: ReturnType<typeof normalizeConfig>,
  provider: SemanticBackfillEmbeddingProvider
) {
  if (config.presentationMode && config.executionMode !== "plan") {
    throw new SemanticBackfillSafetyError("presentation_mode_write_blocked");
  }
  if (provider.model !== config.model || provider.dimension !== config.dimension || provider.name !== config.provider) {
    throw new SemanticBackfillSafetyError("provider_contract_mismatch");
  }
  if (config.executionMode === "mock_write" && (!config.allowMockWrite || provider.usageMode !== "test")) {
    throw new SemanticBackfillSafetyError("mock_write_not_explicitly_allowed");
  }
  if (config.executionMode === "provider_write") {
    const readiness = config.providerWriteReadiness;
    const ready = readiness?.enabled && readiness.providerConfigured && readiness.postgresSemanticStoreReady &&
      !readiness.presentationMode && Boolean(readiness.target) && readiness.explicitApproval && readiness.costLimitConfigured &&
      config.batchSize > 0 && config.maxItems > 0;
    if (!ready) throw new SemanticBackfillSafetyError("provider_write_not_ready");
  }
}

function normalizeCursor(
  cursor: SemanticBackfillCursor | null | undefined,
  config: ReturnType<typeof normalizeConfig>
): SemanticBackfillCursor {
  if (!cursor) {
    return {
      version: 1,
      lastChunkId: null,
      batchNumber: 0,
      succeededCount: 0,
      failedCount: 0,
      retryChunkIds: [],
      provider: config.provider,
      model: config.model,
      dimension: config.dimension,
      embeddingFormatVersion: config.embeddingFormatVersion
    };
  }
  if (cursor.version !== 1 || cursor.provider !== config.provider || cursor.model !== config.model ||
    cursor.dimension !== config.dimension || cursor.embeddingFormatVersion !== config.embeddingFormatVersion) {
    throw new SemanticBackfillSafetyError("cursor_contract_mismatch");
  }
  return { ...cursor, retryChunkIds: uniqueSorted(cursor.retryChunkIds) };
}

async function prepareItem(
  candidate: SemanticBackfillCandidate,
  config: ReturnType<typeof normalizeConfig>,
  store: SemanticBackfillStore
): Promise<PreparedItem> {
  const embeddingText = buildSemanticEmbeddingText(candidate);
  const semanticHash = semanticContentHash({ ...candidate, formatVersion: config.embeddingFormatVersion });
  const chunkContentHash = candidate.contentHash || semanticHash;
  const skipReason = ineligibleReason(candidate);
  if (skipReason) {
    return { candidate, embeddingText, semanticHash, chunkContentHash, initialStatus: "skipped", category: skipReason };
  }
  const exact = await store.getEmbeddingState({
    chunkId: candidate.chunkId,
    provider: config.provider,
    model: config.model,
    contentHash: semanticHash,
    chunkContentHash
  });
  if (exact?.status === SEMANTIC_EMBEDDING_STATUS.READY && exact.dimension === config.dimension && exact.isCurrent) {
    return { candidate, embeddingText, semanticHash, chunkContentHash, initialStatus: "ready", category: "already_ready" };
  }
  const previous = exact ?? await store.getLatestEmbeddingState({
    chunkId: candidate.chunkId,
    provider: config.provider,
    model: config.model
  });
  return {
    candidate,
    embeddingText,
    semanticHash,
    chunkContentHash,
    initialStatus: previous ? "stale" : "missing",
    category: previous ? staleCategory(previous, semanticHash, chunkContentHash, config.dimension) : "embedding_missing"
  };
}

async function processBatch(
  items: PreparedItem[],
  config: ReturnType<typeof normalizeConfig>,
  dependencies: SemanticBackfillDependencies,
  report: SemanticBackfillReport
) {
  let processed = 0;
  let lastChunkId: string | null = null;
  const retryChunkIds: string[] = [];
  const actionable: PreparedItem[] = [];

  for (const item of items) {
    countInitial(item, report);
    if (item.initialStatus === "missing" || item.initialStatus === "stale") {
      report.estimatedCharacters += item.candidate.content.length;
      report.estimatedTokens += estimateTokenCount(item.candidate.content);
    }
    if (item.initialStatus === "skipped" || item.initialStatus === "ready" || config.executionMode === "plan") {
      const status = item.initialStatus === "ready" ? "ready" : item.initialStatus;
      report.items.push({ chunkId: item.candidate.chunkId, status, initialStatus: item.initialStatus, category: item.category, attempts: 0 });
      dependencies.onProgress?.({ event: "item", batchNumber: report.resumeCursor.batchNumber, chunkId: item.candidate.chunkId, status, category: item.category });
      processed += 1;
      lastChunkId = item.candidate.chunkId;
    } else {
      actionable.push(item);
    }
  }

  if (config.executionMode === "plan" || !actionable.length) {
    return { processed, lastChunkId, retryChunkIds, aborted: false };
  }

  report.attempted += actionable.length;
  const providerAttempt = await embedWithRetry(actionable, config, dependencies, report);
  if (!providerAttempt.ok) {
    for (const item of actionable) {
      report.failed += 1;
      if (providerAttempt.retryable) retryChunkIds.push(item.candidate.chunkId);
      report.items.push({
        chunkId: item.candidate.chunkId,
        status: providerAttempt.retryable ? "retryable" : "failed",
        initialStatus: item.initialStatus,
        category: providerAttempt.category,
        attempts: providerAttempt.attempts
      });
      processed += 1;
      lastChunkId = item.candidate.chunkId;
    }
    return { processed, lastChunkId, retryChunkIds, aborted: false };
  }

  const results = providerAttempt.results;
  if (results.length !== actionable.length) {
    for (const item of actionable) {
      report.failed += 1;
      report.items.push({ chunkId: item.candidate.chunkId, status: "failed", initialStatus: item.initialStatus, category: "provider_output_count_mismatch", attempts: providerAttempt.attempts });
      processed += 1;
      lastChunkId = item.candidate.chunkId;
    }
    return { processed, lastChunkId, retryChunkIds, aborted: false };
  }

  for (let index = 0; index < actionable.length; index += 1) {
    const item = actionable[index];
    if (dependencies.abortSignal?.aborted) {
      retryChunkIds.push(...actionable.slice(index).map((remaining) => remaining.candidate.chunkId));
      dependencies.onProgress?.({ event: "aborted", batchNumber: report.resumeCursor.batchNumber });
      return { processed, lastChunkId, retryChunkIds, aborted: true };
    }
    const result = results[index];
    const validation = validateProviderResult(result, config);
    if (!validation.ok) {
      report.failed += 1;
      report.items.push({ chunkId: item.candidate.chunkId, status: "failed", initialStatus: item.initialStatus, category: validation.category, attempts: providerAttempt.attempts });
      processed += 1;
      lastChunkId = item.candidate.chunkId;
      continue;
    }

    const storeAttempt = await writeWithRetry(item, validation.result, config, dependencies.store, report);
    if (storeAttempt.ok) {
      report.succeeded += 1;
      report.items.push({ chunkId: item.candidate.chunkId, status: "succeeded", initialStatus: item.initialStatus, category: "stored", attempts: providerAttempt.attempts + storeAttempt.retries });
    } else {
      report.failed += 1;
      if (storeAttempt.retryable) retryChunkIds.push(item.candidate.chunkId);
      report.items.push({ chunkId: item.candidate.chunkId, status: storeAttempt.retryable ? "retryable" : "failed", initialStatus: item.initialStatus, category: storeAttempt.category, attempts: providerAttempt.attempts + storeAttempt.retries });
    }
    processed += 1;
    lastChunkId = item.candidate.chunkId;
  }

  return { processed, lastChunkId, retryChunkIds, aborted: false };
}

async function embedWithRetry(
  items: PreparedItem[],
  config: ReturnType<typeof normalizeConfig>,
  dependencies: SemanticBackfillDependencies,
  report: SemanticBackfillReport
): Promise<{ ok: true; results: EmbeddingResult[]; attempts: number } | { ok: false; category: string; retryable: boolean; attempts: number }> {
  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    try {
      report.providerBatchCount += 1;
      const results = await dependencies.provider.embedBatch(items.map((item) => item.embeddingText));
      return { ok: true, results, attempts: attempt + 1 };
    } catch (error) {
      const category = safeEmbeddingErrorCategory(error);
      const retryable = isRetryableProviderCategory(category);
      if (!retryable || attempt === config.maxRetries) return { ok: false, category, retryable, attempts: attempt + 1 };
      report.retried += items.length;
    }
  }
  return { ok: false, category: "provider_error", retryable: false, attempts: config.maxRetries + 1 };
}

async function writeWithRetry(
  item: PreparedItem,
  result: EmbeddingResult,
  config: ReturnType<typeof normalizeConfig>,
  store: SemanticBackfillStore,
  report: SemanticBackfillReport
): Promise<{ ok: true; retries: number } | { ok: false; category: string; retryable: boolean; retries: number }> {
  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    try {
      await store.upsertEmbedding({
        id: embeddingRowId(item.candidate.chunkId, config.provider, config.model, item.semanticHash),
        chunkId: item.candidate.chunkId,
        provider: config.provider,
        model: config.model,
        dimension: config.dimension,
        contentHash: item.semanticHash,
        chunkContentHash: item.chunkContentHash,
        embeddingFormatVersion: config.embeddingFormatVersion,
        embedding: result.embedding,
        status: SEMANTIC_EMBEDDING_STATUS.READY,
        metadata: { source: "semantic-backfill", executionMode: config.executionMode }
      });
      report.storeWriteCount += 1;
      return { ok: true, retries: attempt };
    } catch (error) {
      const operationError = error instanceof SemanticBackfillOperationError ? error : new SemanticBackfillOperationError("store_unavailable", true);
      if (!operationError.retryable || attempt === config.maxRetries) {
        return { ok: false, category: operationError.category, retryable: operationError.retryable, retries: attempt };
      }
      report.retried += 1;
    }
  }
  return { ok: false, category: "store_unavailable", retryable: true, retries: config.maxRetries };
}

function validateProviderResult(result: EmbeddingResult | undefined, config: ReturnType<typeof normalizeConfig>) {
  if (!result) return { ok: false as const, category: "provider_output_missing" };
  if (result.model !== config.model) return { ok: false as const, category: "provider_model_mismatch" };
  if (result.dimension !== config.dimension) return { ok: false as const, category: "dimension_mismatch" };
  const validation = validateVector(result.embedding, config.dimension);
  if (!validation.ok) return { ok: false as const, category: validation.error };
  return { ok: true as const, result: { ...result, embedding: validation.vector } };
}

function ineligibleReason(candidate: SemanticBackfillCandidate): SemanticBackfillSkipReason | null {
  if (!candidate.isActive) return "inactive";
  if (candidate.deletedAt) return "deleted";
  if (!candidate.isPublished) return "unpublished";
  if (!candidate.aiUsable) return "ai_disabled";
  if (!candidate.assistantUsable) return "assistant_disabled";
  if (!candidate.ragUsable) return "rag_disabled";
  if (candidate.indexStatus !== "INDEXED") return "not_indexed";
  if (!candidate.content.trim()) return "empty_content";
  return null;
}

function staleCategory(state: SemanticEmbeddingState, semanticHash: string, chunkContentHash: string, dimension: number) {
  if (state.status !== SEMANTIC_EMBEDDING_STATUS.READY) return `previous_${state.status.toLowerCase()}`;
  if (state.dimension !== dimension) return "dimension_changed";
  if (state.contentHash !== semanticHash) return "content_hash_changed";
  if (state.chunkContentHash !== chunkContentHash) return "chunk_content_hash_changed";
  return "embedding_not_current";
}

function countInitial(item: PreparedItem, report: SemanticBackfillReport) {
  if (item.initialStatus === "skipped") report.skipped += 1;
  else report.eligible += 1;
  if (item.initialStatus === "ready") report.ready += 1;
  if (item.initialStatus === "missing") report.missing += 1;
  if (item.initialStatus === "stale") report.stale += 1;
}

function createReport(config: ReturnType<typeof normalizeConfig>, cursor: SemanticBackfillCursor): SemanticBackfillReport {
  return {
    executionMode: config.executionMode,
    provider: config.provider,
    model: config.model,
    dimension: config.dimension,
    eligible: 0,
    skipped: 0,
    ready: 0,
    missing: 0,
    stale: 0,
    attempted: 0,
    succeeded: 0,
    failed: 0,
    retried: 0,
    providerBatchCount: 0,
    storeWriteCount: 0,
    resumeCursor: { ...cursor },
    aborted: false,
    durationMs: 0,
    estimatedCharacters: 0,
    estimatedTokens: 0,
    cost: "not_calculated",
    writesPerformed: false,
    providerCallsPerformed: false,
    items: []
  };
}

function finalizeReport(report: SemanticBackfillReport, startedAt: number, now: (() => number) | undefined) {
  report.durationMs = Math.max(0, (now ?? Date.now)() - startedAt);
  report.writesPerformed = report.storeWriteCount > 0;
  report.providerCallsPerformed = report.providerBatchCount > 0;
  report.resumeCursor.retryChunkIds = uniqueSorted(report.resumeCursor.retryChunkIds);
  return report;
}

function embeddingRowId(chunkId: string, provider: string, model: string, contentHash: string) {
  return `emb_${createHash("sha256").update(`${chunkId}:${provider}:${model}:${contentHash}`).digest("hex").slice(0, 28)}`;
}

function isRetryableProviderCategory(category: string) {
  return ["provider_timeout", "rate_limit", "network_error", "provider_unavailable"].includes(category);
}

function estimateTokenCount(content: string) {
  const trimmed = content.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(Math.max(trimmed.split(/\s+/).length * 1.25, trimmed.replace(/\s+/g, "").length / 5.5)));
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.round(value as number), min), max);
}

function uniqueSorted(values: string[]) {
  return Array.from(new Set(values.filter(Boolean))).sort((left, right) => left.localeCompare(right));
}
