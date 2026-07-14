import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type {
  SemanticBackfillCandidate,
  SemanticBackfillSource,
  SemanticBackfillStore
} from "../lib/ai/semantic-backfill-runner";
import type { SemanticEmbeddingState, SemanticEmbeddingUpsertInput } from "../lib/ai/semantic-store";

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

async function main() {
  const runner = await import("../lib/ai/semantic-backfill-runner");
  const { DeterministicMockEmbeddingProvider } = await import("../tests/fixtures/mock-embedding-provider");
  const candidates = fixtureCandidates();

  const planStore = new MemorySemanticStore();
  const planProvider = new DeterministicMockEmbeddingProvider();
  const plan = await runner.runSemanticBackfill({
    config: config("plan"),
    dependencies: dependencies(candidates, planProvider, planStore)
  });
  assert.equal(plan.providerCallsPerformed, false);
  assert.equal(plan.writesPerformed, false);
  assert.equal(planStore.writeCount, 0);
  assert.equal(planProvider.callCount, 0);
  assert.ok(plan.missing > 0);
  assert.ok(plan.skipped > 0);

  const store = new MemorySemanticStore();
  const provider = new DeterministicMockEmbeddingProvider();
  const first = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies(candidates, provider, store)
  });
  assert.equal(first.failed, 0);
  assert.equal(first.succeeded, 4);
  assert.equal(store.rows.length, 4);
  assert.equal(provider.embeddedTextCount, 4);

  const secondProvider = new DeterministicMockEmbeddingProvider();
  const second = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies(candidates, secondProvider, store)
  });
  assert.equal(second.ready, 4);
  assert.equal(second.succeeded, 0);
  assert.equal(secondProvider.callCount, 0);
  assert.equal(store.rows.length, 4);

  const changed = candidates.map((candidate) => candidate.chunkId === "chunk-002"
    ? { ...candidate, content: `${candidate.content} Guncellenmis metin.`, contentHash: "chunk-hash-002-v2" }
    : candidate);
  const staleProvider = new DeterministicMockEmbeddingProvider();
  const stale = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies(changed, staleProvider, store)
  });
  assert.equal(stale.stale, 1);
  assert.equal(stale.succeeded, 1);
  assert.equal(staleProvider.embeddedTextCount, 1);
  assert.equal(store.rows.filter((row) => row.chunkId === "chunk-002").length, 2);

  const retryProvider = new DeterministicMockEmbeddingProvider({ transientBatchFailures: 1 });
  const retry = await runner.runSemanticBackfill({
    config: { ...config("mock_write"), maxItems: 1 },
    dependencies: dependencies([freshCandidate("retry-001")], retryProvider, new MemorySemanticStore())
  });
  assert.equal(retry.succeeded, 1);
  assert.equal(retry.retried, 1);
  assert.equal(retryProvider.callCount, 2);

  const exhaustedProvider = new DeterministicMockEmbeddingProvider({ persistentBatchFailure: "provider_timeout" });
  const exhausted = await runner.runSemanticBackfill({
    config: { ...config("mock_write"), maxItems: 1 },
    dependencies: dependencies([freshCandidate("retry-exhausted")], exhaustedProvider, new MemorySemanticStore())
  });
  assert.equal(exhausted.failed, 1);
  assert.equal(exhausted.items[0]?.status, "retryable");
  assert.equal(exhaustedProvider.callCount, 3);

  const mismatch = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies(
      [freshCandidate("mismatch-001"), freshCandidate("mismatch-002")],
      new DeterministicMockEmbeddingProvider({ outputCountMismatchOnCall: 1 }),
      new MemorySemanticStore()
    )
  });
  assert.equal(mismatch.failed, 2);
  assert.ok(mismatch.items.every((item) => item.category === "provider_output_count_mismatch"));

  for (const [fault, category] of [["dimension", "dimension_mismatch"], ["nan", "non_finite_value"], ["infinity", "non_finite_value"]] as const) {
    const faultProvider = new DeterministicMockEmbeddingProvider({ vectorFaults: [{ includes: "FAULT", fault }] });
    const faultStore = new MemorySemanticStore();
    const faultReport = await runner.runSemanticBackfill({
      config: { ...config("mock_write"), maxItems: 1 },
      dependencies: dependencies([{ ...freshCandidate(`fault-${fault}`), content: "FAULT" }], faultProvider, faultStore)
    });
    assert.equal(faultReport.failed, 1);
    assert.equal(faultReport.items[0]?.category, category);
    assert.equal(faultStore.writeCount, 0);
  }

  const partialStore = new MemorySemanticStore();
  const partial = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies(
      [{ ...freshCandidate("partial-good"), content: "GOOD" }, { ...freshCandidate("partial-bad"), content: "BAD_NAN" }],
      new DeterministicMockEmbeddingProvider({ vectorFaults: [{ includes: "BAD_NAN", fault: "nan" }] }),
      partialStore
    )
  });
  assert.equal(partial.succeeded, 1);
  assert.equal(partial.failed, 1);
  assert.equal(partialStore.writeCount, 1);

  const transientStore = new MemorySemanticStore({ transientWriteFailures: 1 });
  const storeRetry = await runner.runSemanticBackfill({
    config: { ...config("mock_write"), maxItems: 1 },
    dependencies: dependencies([freshCandidate("store-retry")], new DeterministicMockEmbeddingProvider(), transientStore)
  });
  assert.equal(storeRetry.succeeded, 1);
  assert.equal(storeRetry.retried, 1);

  const abortController = new AbortController();
  const abortStore = new MemorySemanticStore({ onWrite: () => abortController.abort() });
  const abortCandidates = [freshCandidate("abort-001"), freshCandidate("abort-002"), freshCandidate("abort-003")];
  const aborted = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: { ...dependencies(abortCandidates, new DeterministicMockEmbeddingProvider(), abortStore), abortSignal: abortController.signal }
  });
  assert.equal(aborted.aborted, true);
  assert.equal(aborted.succeeded, 1);
  assert.deepEqual(aborted.resumeCursor.retryChunkIds, ["abort-002", "abort-003"]);

  const resumeProvider = new DeterministicMockEmbeddingProvider();
  const resumed = await runner.runSemanticBackfill({
    config: config("mock_write"),
    cursor: aborted.resumeCursor,
    dependencies: dependencies(abortCandidates, resumeProvider, abortStore)
  });
  assert.equal(resumed.succeeded, 2);
  assert.equal(resumeProvider.embeddedTextCount, 2);
  assert.equal(abortStore.rows.length, 3);
  assert.equal(resumed.resumeCursor.retryChunkIds.length, 0);

  await assert.rejects(
    runner.runSemanticBackfill({
      config: { ...config("mock_write"), presentationMode: true },
      dependencies: dependencies([freshCandidate("presentation")], new DeterministicMockEmbeddingProvider(), new MemorySemanticStore())
    }),
    (error: unknown) => error instanceof runner.SemanticBackfillSafetyError && error.category === "presentation_mode_write_blocked"
  );

  const lexicalProvider = new DeterministicMockEmbeddingProvider();
  const lexical = await runner.runSemanticBackfill({
    config: { ...config("mock_write"), retrievalMode: "lexical" },
    dependencies: dependencies([freshCandidate("lexical")], lexicalProvider, new MemorySemanticStore())
  });
  assert.equal(lexical.aborted, true);
  assert.equal(lexicalProvider.callCount, 0);

  await assert.rejects(
    runner.runSemanticBackfill({
      config: { ...config("provider_write"), allowMockWrite: false },
      dependencies: dependencies([freshCandidate("provider-write")], new DeterministicMockEmbeddingProvider(), new MemorySemanticStore())
    }),
    (error: unknown) => error instanceof runner.SemanticBackfillSafetyError && error.category === "provider_write_not_ready"
  );
  assert.throws(
    () => runner.assertDisposableSemanticBackfillDatabaseUrl("postgresql://user:secret@db.example.com/prod?schema=public"),
    (error: unknown) => error instanceof runner.SemanticBackfillSafetyError && error.category === "remote_or_non_disposable_database_rejected"
  );

  const unavailableStore = new MemorySemanticStore({ available: false });
  const storeUnavailableReport = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies([freshCandidate("store-down")], new DeterministicMockEmbeddingProvider(), unavailableStore)
  });
  assert.equal(storeUnavailableReport.aborted, true);
  assert.equal(storeUnavailableReport.items[0]?.category, "store_store_unavailable");

  const unavailableProviderBase = new DeterministicMockEmbeddingProvider();
  const unavailableProvider = {
    name: unavailableProviderBase.name,
    model: unavailableProviderBase.model,
    dimension: unavailableProviderBase.dimension,
    usageMode: unavailableProviderBase.usageMode,
    readiness: () => ({ ready: false, reason: "provider_unavailable" }),
    embedBatch: (texts: string[]) => unavailableProviderBase.embedBatch(texts)
  };
  const providerUnavailableReport = await runner.runSemanticBackfill({
    config: config("mock_write"),
    dependencies: dependencies([freshCandidate("provider-down")], unavailableProvider, new MemorySemanticStore())
  });
  assert.equal(providerUnavailableReport.aborted, true);
  assert.equal(providerUnavailableReport.items[0]?.category, "provider_provider_unavailable");

  const serialized = JSON.stringify({ report: first, apiKey: undefined, databaseUrl: undefined });
  assert.equal(serialized.includes("HASSAS HAM METIN"), false);
  assert.equal(serialized.includes("pgvector_test_password_2026"), false);
  assert.equal(serialized.includes("embedding\":"), false);

  console.log("Semantic backfill tests passed.");
  console.log(`Plan eligible/skipped: ${plan.eligible}/${plan.skipped}`);
  console.log(`Initial writes: ${first.storeWriteCount}`);
  console.log(`Idempotent second-run provider calls: ${secondProvider.callCount}`);
  console.log(`Stale version rows: ${store.rows.filter((row) => row.chunkId === "chunk-002").length}`);
  console.log(`Abort/resume writes: ${aborted.succeeded}+${resumed.succeeded}`);
}

function config(executionMode: "plan" | "mock_write" | "provider_write") {
  return {
    executionMode,
    provider: "mock-test",
    model: "deterministic-mock-v1",
    dimension: 8,
    batchSize: 4,
    maxItems: 100,
    maxRetries: 2,
    allowMockWrite: executionMode === "mock_write",
    retrievalMode: "hybrid_shadow" as const
  };
}

function dependencies(
  candidates: SemanticBackfillCandidate[],
  provider: { name: string; model: string; dimension: number; usageMode: string; readiness(): { ready: boolean; reason?: string }; embedBatch(texts: string[]): Promise<Array<{ embedding: number[]; model: string; dimension: number }>> },
  store: MemorySemanticStore
) {
  return { source: new MemorySource(candidates), provider, store };
}

class MemorySource implements SemanticBackfillSource {
  constructor(private readonly candidates: SemanticBackfillCandidate[]) {}

  async listCandidates(input: { afterChunkId: string | null; limit: number }) {
    return this.sorted().filter((candidate) => !input.afterChunkId || candidate.chunkId > input.afterChunkId).slice(0, input.limit);
  }

  async getCandidatesByIds(chunkIds: string[]) {
    const ids = new Set(chunkIds);
    return this.sorted().filter((candidate) => ids.has(candidate.chunkId));
  }

  private sorted() {
    return [...this.candidates].sort((left, right) => left.chunkId.localeCompare(right.chunkId));
  }
}

class MemorySemanticStore implements SemanticBackfillStore {
  readonly rows: SemanticEmbeddingState[] = [];
  writeCount = 0;
  private remainingWriteFailures: number;

  constructor(private readonly options: { transientWriteFailures?: number; onWrite?: () => void; available?: boolean } = {}) {
    this.remainingWriteFailures = options.transientWriteFailures ?? 0;
  }

  readiness() {
    return this.options.available === false
      ? { available: false as const, reason: "store_unavailable" as const }
      : { available: true as const };
  }

  async getEmbeddingState(input: { chunkId: string; provider: string; model: string; contentHash: string; chunkContentHash?: string }) {
    const row = this.rows.find((item) => item.chunkId === input.chunkId && item.provider === input.provider && item.model === input.model && item.contentHash === input.contentHash);
    return row ? { ...row, isCurrent: input.chunkContentHash ? row.chunkContentHash === input.chunkContentHash : true } : null;
  }

  async getLatestEmbeddingState(input: { chunkId: string; provider: string; model: string }) {
    return [...this.rows].reverse().find((item) => item.chunkId === input.chunkId && item.provider === input.provider && item.model === input.model) ?? null;
  }

  async upsertEmbedding(input: SemanticEmbeddingUpsertInput) {
    if (this.remainingWriteFailures > 0) {
      this.remainingWriteFailures -= 1;
      const { SemanticBackfillOperationError } = await import("../lib/ai/semantic-backfill-runner");
      throw new SemanticBackfillOperationError("store_connection_temporary", true);
    }
    this.writeCount += 1;
    const next: SemanticEmbeddingState = {
      chunkId: input.chunkId,
      provider: input.provider,
      model: input.model,
      dimension: input.dimension,
      contentHash: input.contentHash,
      chunkContentHash: input.chunkContentHash,
      embeddingFormatVersion: input.embeddingFormatVersion,
      status: input.status ?? "READY",
      isCurrent: true,
      updatedAt: new Date(this.rows.length + 1).toISOString()
    };
    const existing = this.rows.findIndex((row) => row.chunkId === input.chunkId && row.provider === input.provider && row.model === input.model && row.contentHash === input.contentHash);
    if (existing >= 0) this.rows[existing] = next;
    else this.rows.push(next);
    this.options.onWrite?.();
  }
}

function fixtureCandidates() {
  return [
    freshCandidate("chunk-001"),
    freshCandidate("chunk-002"),
    freshCandidate("chunk-003"),
    freshCandidate("chunk-004"),
    { ...freshCandidate("chunk-005"), isPublished: false },
    { ...freshCandidate("chunk-006"), content: "" }
  ];
}

function freshCandidate(chunkId: string): SemanticBackfillCandidate {
  return {
    chunkId,
    documentId: `doc-${chunkId}`,
    title: `Test ${chunkId}`,
    heading: "Guvenli test",
    content: `HASSAS HAM METIN ${chunkId} icin sentetik hukuk bilgi merkezi icerigi.`,
    contentHash: `chunk-hash-${chunkId}`,
    isActive: true,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: "INDEXED",
    deletedAt: null
  };
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Semantic backfill test failed.");
  process.exitCode = 1;
});
