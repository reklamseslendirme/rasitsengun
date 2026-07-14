import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
  semanticContentHash
} from "../lib/ai/semantic-content-hash";
import type { SemanticBackfillCandidate, SemanticBackfillSource } from "../lib/ai/semantic-backfill-runner";
import type { LegalKnowledgeRetrievalCandidate } from "../lib/ai/retrieval";
import type { SemanticStore } from "../lib/ai/semantic-store";
import { ragQualityCandidates, ragQualityDocuments, excludedRagQualityChunkIds } from "../tests/fixtures/rag-quality-corpus";
import { ragQualityQueryCases } from "../tests/fixtures/rag-quality-queries";
import { DeterministicMockEmbeddingProvider } from "../tests/fixtures/mock-embedding-provider";

type Mode = "all" | "migration" | "semantic" | "backfill" | "shadow-evaluation";

type CommandResult = {
  stdout: string;
  stderr: string;
};

type PgClient = {
  $executeRaw: (query: unknown) => Promise<number>;
  $queryRaw: <T = unknown>(query: unknown) => Promise<T>;
  $disconnect: () => Promise<void>;
};

type PrismaNamespace = {
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => unknown;
};

type MigrationSummary = {
  appliedMigrationCount: number;
  extensionOk: boolean;
  tableOk: boolean;
  vectorColumnOk: boolean;
  uniqueIndexOk: boolean;
  foreignKeyOk: boolean;
  filterIndexOk: boolean;
  annIndexAbsent: boolean;
};

type SemanticSummary = {
  embeddingRowsAfterUpsert: number;
  duplicateRowsForUniqueKey: number;
  versionRowsForChunk: number;
  alternateProviderRows: number;
  topChunkId: string;
  topSimilarity: number;
  wrongProviderResults: number;
  wrongModelResults: number;
  wrongDimensionResults: number;
  invalidVectorReasons: string[];
  idempotentEmbeddingCount: number;
  shadowFallbackOk: boolean;
  lexicalStoreSkipped: boolean;
  presentationStoreSkipped: boolean;
};

type BackfillSummary = {
  eligible: number;
  skipped: number;
  firstRunWrites: number;
  secondRunWrites: number;
  secondRunProviderCalls: number;
  staleDetected: number;
  changedChunkWrites: number;
  changedChunkVersionRows: number;
  oldVersionPreserved: boolean;
  resumeFirstRunWrites: number;
  resumeSecondRunWrites: number;
  resumeSkippedSuccessfulItems: boolean;
  retryProviderCalls: number;
  retrySucceeded: boolean;
};

type ShadowEvaluationSummary = {
  cases: number;
  lexicalRecallAt5: number;
  hybridRecallAt5: number;
  lexicalTopSourceAccuracy: number;
  hybridTopSourceAccuracy: number;
  lexicalDuplicateRatio: number;
  hybridDuplicateRatio: number;
  noSourcesAccuracy: number;
  topSourceChangedRate: number;
  topSourceOverlapRate: number;
  semanticCandidateAvailability: number;
  shadowFailureRate: number;
  lexicalFallbackRate: number;
  averageLexicalDurationMs: number;
  averageSemanticDurationMs: number;
  averageHybridDurationMs: number;
  acceptancePassed: boolean;
};

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => {
  if (request === "server-only") return {};
  return originalLoad(request, parent, isMain);
};

const CONFIG = {
  composeFile: "docker-compose.pgvector-test.yml",
  composeProject: "rasit-pgvector-test",
  image: "pgvector/pgvector:pg16",
  containerName: "rasit-sengun-pgvector-test-db",
  networkName: "rasit-sengun-pgvector-test-net",
  volumeName: "rasit-sengun-pgvector-test-data",
  dbName: "rasit_pgvector_test",
  dbUser: "pgvector_test_user",
  dbPassword: "pgvector_test_password_2026",
  defaultPort: 55439,
  maxPort: 55489
} as const;

const PROVIDER = "openai";
const MODEL = "pgvector-smoke-model";
const DIMENSION = 3;
const CHUNKS = {
  tebligat: { id: "pgv_chunk_tebligat", hash: "chunk-hash-tebligat-v1" },
  arabuluculuk: { id: "pgv_chunk_arabuluculuk", hash: "chunk-hash-arabuluculuk-v1" },
  belge: { id: "pgv_chunk_belge", hash: "chunk-hash-belge-v1" },
  pending: { id: "pgv_chunk_pending", hash: "chunk-hash-pending-v1" },
  staleOnly: { id: "pgv_chunk_stale_only", hash: "chunk-hash-stale-current-v1" },
  inactive: { id: "pgv_chunk_inactive", hash: "chunk-hash-inactive-v1" },
  unpublished: { id: "pgv_chunk_unpublished", hash: "chunk-hash-unpublished-v1" }
} as const;

async function main() {
  if (process.argv[2] === "worker") {
    await runWorker(parseMode(process.argv[3]));
    return;
  }

  const mode = parseMode(process.argv[2]);
  const keepEnvironment = process.env.KEEP_PGVECTOR_TEST_ENV === "true";
  let port: number = CONFIG.defaultPort;
  let postgresClientGenerated = false;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousDirectUrl = process.env.DIRECT_URL;
  let cleanupVerified = false;
  let sqliteClientRestored = false;

  try {
    assertComposeFileExists();
    assertDockerAvailable();
    composeDown(CONFIG.defaultPort, true);
    port = await chooseFreePort(CONFIG.defaultPort, CONFIG.maxPort);

    const databaseUrl = disposableDatabaseUrl(port);
    assertDisposableDatabaseUrl(databaseUrl, port);

    composeUp(port);
    await waitForContainerHealth();

    postgresClientGenerated = true;
    runPostgresGenerate(databaseUrl);

    const firstDeploy = runPostgresMigrateDeploy(databaseUrl);
    assertNoSecretLeak(firstDeploy);
    runWorkerProcess(mode, databaseUrl, port);
  } finally {
    restoreEnv(previousDatabaseUrl, previousDirectUrl);
    if (!keepEnvironment) {
      composeDown(port, false);
      cleanupVerified = verifyDockerCleanup();
    } else {
      console.warn("KEEP_PGVECTOR_TEST_ENV=true: disposable pgvector environment was left running for local debugging.");
    }

    if (postgresClientGenerated) {
      runSqliteGenerate();
      sqliteClientRestored = true;
    }
  }

  console.log(`Cleanup verified: ${cleanupVerified}`);
  console.log(`SQLite client restored: ${sqliteClientRestored}`);
}

async function runWorker(mode: Mode) {
  const databaseUrl = process.env.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL;
  const port = Number(process.env.PGVECTOR_TEST_PORT);
  assert.ok(databaseUrl, "DATABASE_URL is required for pgvector worker.");
  assert.equal(directUrl, databaseUrl, "Disposable worker requires DIRECT_URL to match DATABASE_URL.");
  assert.ok(Number.isInteger(port), "PGVECTOR_TEST_PORT is required for pgvector worker.");
  assertDisposableDatabaseUrl(databaseUrl, port);

  const summary: {
    mode: Mode;
    port: number;
    databaseHost: string;
    dockerImage: string;
    migration: MigrationSummary | null;
    semantic: SemanticSummary | null;
    backfill: BackfillSummary | null;
    shadowEvaluation: ShadowEvaluationSummary | null;
    secondDeployNoop: boolean;
    cleanupVerified: boolean;
    sqliteClientRestored: boolean;
  } = {
    mode,
    port,
    databaseHost: "127.0.0.1",
    dockerImage: CONFIG.image,
    migration: null,
    semantic: null,
    backfill: null,
    shadowEvaluation: null,
    secondDeployNoop: false,
    cleanupVerified: false,
    sqliteClientRestored: false
  };

  const { PrismaClient, Prisma } = await import("@prisma/client");
  const db = new PrismaClient({ log: ["error"] }) as PgClient;
  try {
    const migrationSummary = await validateMigration(db, Prisma);
    summary.migration = migrationSummary;
    if (mode === "all" || mode === "semantic") {
      summary.semantic = await runSemanticSmoke(db, Prisma);
    }
    if (mode === "backfill") {
      summary.backfill = await runBackfillSmoke(db, Prisma);
    }
    if (mode === "shadow-evaluation") {
      summary.shadowEvaluation = await runShadowEvaluationSmoke(db, Prisma);
    }

    const migrationCountBefore = migrationSummary.appliedMigrationCount;
    const embeddingCountBefore = await countRows(db, Prisma, "KnowledgeChunkEmbedding");
    await db.$disconnect();

    const secondDeploy = runPostgresMigrateDeploy(databaseUrl);
    assertNoSecretLeak(secondDeploy);

    const verifyDb = new PrismaClient({ log: ["error"] }) as PgClient;
    try {
      const migrationCountAfter = await appliedMigrationCount(verifyDb, Prisma);
      const embeddingCountAfter = await countRows(verifyDb, Prisma, "KnowledgeChunkEmbedding");
      assert.equal(migrationCountAfter, migrationCountBefore, "Second migration deploy should not add migrations.");
      assert.equal(embeddingCountAfter, embeddingCountBefore, "Second migration deploy should not change embeddings.");
      summary.secondDeployNoop = true;
      if (summary.semantic) {
        summary.semantic.idempotentEmbeddingCount = embeddingCountAfter;
      }
    } finally {
      await verifyDb.$disconnect();
    }
  } finally {
    await db.$disconnect().catch(() => undefined);
  }

  printSummary(summary);
}

function runWorkerProcess(mode: Mode, databaseUrl: string, port: number) {
  const result = runCommand(process.platform === "win32" ? "npx.cmd" : "npx", [
    "tsx",
    "scripts/test-pgvector-disposable.ts",
    "worker",
    mode
  ], {
    label: "pgvector smoke worker",
    env: {
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      PGVECTOR_TEST_PORT: String(port)
    }
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
}

function parseMode(value: string | undefined): Mode {
  if (!value || value === "all") return "all";
  if (value === "migration" || value === "semantic" || value === "backfill" || value === "shadow-evaluation") return value;
  throw new Error(`Unsupported pgvector test mode: ${value}`);
}

function assertComposeFileExists() {
  if (!existsSync(path.join(process.cwd(), CONFIG.composeFile))) {
    throw new Error(`${CONFIG.composeFile} is required for disposable pgvector smoke tests.`);
  }
}

function assertDockerAvailable() {
  runCommand("docker", ["--version"], { label: "docker --version" });
  runCommand("docker", ["compose", "version"], { label: "docker compose version" });
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free local pgvector test port found in ${start}-${end}.`);
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}

function disposableDatabaseUrl(port: number) {
  return `postgresql://${CONFIG.dbUser}:${CONFIG.dbPassword}@127.0.0.1:${port}/${CONFIG.dbName}?schema=public`;
}

function assertDisposableDatabaseUrl(value: string, port: number) {
  const parsed = new URL(value);
  assert.match(parsed.protocol, /^postgres(?:ql)?:$/);
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.port, String(port));
  assert.equal(parsed.username, CONFIG.dbUser);
  assert.equal(parsed.password, CONFIG.dbPassword);
  assert.equal(parsed.pathname, `/${CONFIG.dbName}`);
  assert.equal(parsed.searchParams.get("schema"), "public");
}

function composeUp(port: number) {
  runDockerCompose(["up", "-d"], port, "docker compose up");
}

function composeDown(port: number, allowFailure: boolean) {
  try {
    runDockerCompose(["down", "--volumes", "--remove-orphans"], port, "docker compose down");
  } catch (error) {
    if (!allowFailure) throw error;
  }
}

function runDockerCompose(args: string[], port: number, label: string) {
  return runCommand("docker", [
    "compose",
    "-f",
    CONFIG.composeFile,
    "-p",
    CONFIG.composeProject,
    ...args
  ], {
    label,
    env: { PGVECTOR_TEST_PORT: String(port) }
  });
}

async function waitForContainerHealth() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 90_000) {
    const result = runCommand("docker", [
      "inspect",
      "-f",
      "{{.State.Health.Status}}",
      CONFIG.containerName
    ], { label: "docker inspect health", allowFailure: true });

    if (result.stdout.trim() === "healthy") return;
    await delay(1_500);
  }
  throw new Error("Disposable pgvector container did not become healthy in time.");
}

function runPostgresGenerate(databaseUrl: string) {
  return runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres prisma generate");
}

function runPostgresMigrateDeploy(databaseUrl: string) {
  return runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres prisma migrate deploy");
}

function runSqliteGenerate() {
  const command = process.execPath;
  runCommand(command, ["scripts/prisma-generate.cjs"], {
    label: "sqlite prisma generate",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined }
  });
}

function runNpx(args: string[], databaseUrl: string, label: string) {
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  return runCommand(command, args, {
    label,
    env: {
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl
    }
  });
}

function runCommand(
  command: string,
  args: string[],
  options: {
    label: string;
    env?: Record<string, string | undefined>;
    allowFailure?: boolean;
  }
): CommandResult {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }

  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitizeOutput(result.stdout ?? "");
  const stderr = sanitizeOutput(result.stderr ?? "");

  if (result.error && !options.allowFailure) {
    throw new Error(`${options.label} failed: ${result.error.message}`);
  }
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) {
    throw new Error(`${options.label} exited with ${result.status}\n${stdout}\n${stderr}`.trim());
  }

  return { stdout, stderr };
}

async function validateMigration(db: PgClient, Prisma: PrismaNamespace): Promise<MigrationSummary> {
  const expectedMigrationCount = expectedPostgresMigrationCount();
  const appliedCount = await appliedMigrationCount(db, Prisma);
  assert.equal(appliedCount, expectedMigrationCount, "All PostgreSQL migrations should be applied.");

  const extensionRows = await db.$queryRaw<Array<{ extname: string }>>(Prisma.sql`
    SELECT extname FROM pg_extension WHERE extname = 'vector'
  `);
  assert.equal(extensionRows.length, 1, "pgvector extension should exist.");

  const columns = await db.$queryRaw<Array<{ column_name: string; udt_name: string }>>(Prisma.sql`
    SELECT column_name, udt_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'KnowledgeChunkEmbedding'
  `);
  const columnNames = new Set(columns.map((column) => column.column_name));
  for (const name of [
    "id",
    "chunkId",
    "provider",
    "model",
    "dimension",
    "contentHash",
    "chunkContentHash",
    "embeddingFormatVersion",
    "embedding",
    "status",
    "createdAt",
    "updatedAt"
  ]) {
    assert.ok(columnNames.has(name), `KnowledgeChunkEmbedding.${name} should exist.`);
  }
  assert.equal(columns.find((column) => column.column_name === "embedding")?.udt_name, "vector");

  const constraints = await db.$queryRaw<Array<{ conname: string; contype: string; definition: string }>>(Prisma.sql`
    SELECT conname, contype, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE conrelid = '"KnowledgeChunkEmbedding"'::regclass
  `);
  const foreignKeyOk = constraints.some((constraint) =>
    constraint.contype === "f" &&
    constraint.conname === "KnowledgeChunkEmbedding_chunkId_fkey" &&
    constraint.definition.includes('"KnowledgeChunk"')
  );
  assert.ok(foreignKeyOk, "KnowledgeChunkEmbedding chunk foreign key should exist.");

  const indexes = await db.$queryRaw<Array<{ indexname: string; indexdef: string }>>(Prisma.sql`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'KnowledgeChunkEmbedding'
  `);
  const uniqueIndexOk = indexes.some((index) =>
    /UNIQUE/i.test(index.indexdef) &&
    indexDefHasColumn(index.indexdef, "chunkId") &&
    indexDefHasColumn(index.indexdef, "provider") &&
    indexDefHasColumn(index.indexdef, "model") &&
    indexDefHasColumn(index.indexdef, "contentHash")
  );
  const filterIndexOk = indexes.some((index) =>
    indexDefHasColumn(index.indexdef, "provider") &&
    indexDefHasColumn(index.indexdef, "model") &&
    indexDefHasColumn(index.indexdef, "dimension") &&
    indexDefHasColumn(index.indexdef, "status")
  );
  const annIndexAbsent = indexes.every((index) => !/hnsw|ivfflat/i.test(index.indexdef));
  assert.ok(uniqueIndexOk, "Unique idempotency index should exist.");
  assert.ok(filterIndexOk, "Provider/model/dimension/status filter index should exist.");
  assert.ok(annIndexAbsent, "ANN index should not exist in this phase.");

  return {
    appliedMigrationCount: appliedCount,
    extensionOk: true,
    tableOk: true,
    vectorColumnOk: true,
    uniqueIndexOk,
    foreignKeyOk,
    filterIndexOk,
    annIndexAbsent
  };
}

function indexDefHasColumn(indexDef: string, columnName: string) {
  return indexDef.includes(`"${columnName}"`) || new RegExp(`\\b${columnName}\\b`).test(indexDef);
}

async function runSemanticSmoke(db: PgClient, Prisma: PrismaNamespace): Promise<SemanticSummary> {
  const semanticStoreModule = await import("../lib/ai/semantic-store");
  const shadowModule = await import("../lib/ai/semantic-shadow");
  const { retrieveLegalKnowledgeFromCandidates } = await import("../lib/ai/retrieval");
  const {
    PostgresSemanticStore,
    SEMANTIC_EMBEDDING_STATUS,
    UnavailableSemanticStore,
    semanticScoresFromResults
  } = semanticStoreModule;
  const { retrieveLegalKnowledgeWithSemanticShadow } = shadowModule;
  const store = new PostgresSemanticStore(db as never);

  await insertSmokeKnowledgeFixtures(db, Prisma);

  const tebligatSemanticHash = semanticContentHash({
    title: "Tebligat kontrolü",
    heading: "Tebligat kontrolü",
    content: "Tebligat tarihi ve belge kontrolü için sentetik smoke metni.",
    formatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION
  });
  const arabuluculukSemanticHash = semanticContentHash({
    title: "Arabuluculuk",
    heading: "Arabuluculuk",
    content: "Arabuluculuk başvurusu için sentetik smoke metni.",
    formatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION
  });

  await store.upsertEmbedding({
    id: "pgv_emb_tebligat_v1",
    chunkId: CHUNKS.tebligat.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: tebligatSemanticHash,
    chunkContentHash: CHUNKS.tebligat.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [1, 0, 0],
    status: SEMANTIC_EMBEDDING_STATUS.READY,
    metadata: { fixture: "pgvector-smoke" }
  });
  await store.upsertEmbedding({
    id: "pgv_emb_tebligat_v1_duplicate",
    chunkId: CHUNKS.tebligat.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: tebligatSemanticHash,
    chunkContentHash: CHUNKS.tebligat.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0.98, 0.02, 0.01],
    status: SEMANTIC_EMBEDDING_STATUS.READY,
    metadata: { fixture: "pgvector-smoke-updated" }
  });
  const duplicateRowsForUniqueKey = await countEmbeddingsForKey(db, Prisma, CHUNKS.tebligat.id, PROVIDER, MODEL, tebligatSemanticHash);
  assert.equal(duplicateRowsForUniqueKey, 1, "Upsert should not create a duplicate row for the same unique key.");

  await store.upsertEmbedding({
    id: "pgv_emb_tebligat_stale_version",
    chunkId: CHUNKS.tebligat.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: "stale-semantic-content-hash",
    chunkContentHash: CHUNKS.tebligat.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0, 1, 0],
    status: SEMANTIC_EMBEDDING_STATUS.STALE
  });
  await store.upsertEmbedding({
    id: "pgv_emb_tebligat_alt_provider",
    chunkId: CHUNKS.tebligat.id,
    provider: "fixture-alt-provider",
    model: MODEL,
    dimension: DIMENSION,
    contentHash: tebligatSemanticHash,
    chunkContentHash: CHUNKS.tebligat.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0.5, 0.5, 0.1],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  });
  await store.upsertEmbedding({
    id: "pgv_emb_arabuluculuk_v1",
    chunkId: CHUNKS.arabuluculuk.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: arabuluculukSemanticHash,
    chunkContentHash: CHUNKS.arabuluculuk.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0, 1, 0],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  });
  await store.upsertEmbedding({
    id: "pgv_emb_pending",
    chunkId: CHUNKS.pending.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: "pending-semantic-hash",
    chunkContentHash: CHUNKS.pending.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0, 0, 1],
    status: SEMANTIC_EMBEDDING_STATUS.PENDING
  });
  await store.upsertEmbedding({
    id: "pgv_emb_stale_only",
    chunkId: CHUNKS.staleOnly.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: "stale-only-semantic-hash",
    chunkContentHash: "old-chunk-hash",
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0, 0, 1],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  });
  await store.upsertEmbedding({
    id: "pgv_emb_inactive",
    chunkId: CHUNKS.inactive.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: "inactive-semantic-hash",
    chunkContentHash: CHUNKS.inactive.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0.99, 0.01, 0],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  });
  await store.upsertEmbedding({
    id: "pgv_emb_unpublished",
    chunkId: CHUNKS.unpublished.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    contentHash: "unpublished-semantic-hash",
    chunkContentHash: CHUNKS.unpublished.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [0.99, 0.01, 0],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  });

  await assert.rejects(() => store.upsertEmbedding({
    id: "pgv_emb_bad_dimension",
    chunkId: CHUNKS.tebligat.id,
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION + 1,
    contentHash: "bad-dimension",
    chunkContentHash: CHUNKS.tebligat.hash,
    embeddingFormatVersion: SEMANTIC_EMBEDDING_CONTENT_FORMAT_VERSION,
    embedding: [1, 0, 0],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  }));

  const versionRowsForChunk = await countEmbeddingsForChunkProviderModel(db, Prisma, CHUNKS.tebligat.id, PROVIDER, MODEL);
  const alternateProviderRows = await countEmbeddingsForChunkProviderModel(db, Prisma, CHUNKS.tebligat.id, "fixture-alt-provider", MODEL);
  assert.equal(versionRowsForChunk, 2, "Different content hash should be stored as a separate version.");
  assert.equal(alternateProviderRows, 1, "Different provider should be stored as a separate row.");

  const state = await store.getEmbeddingState({
    chunkId: CHUNKS.tebligat.id,
    provider: PROVIDER,
    model: MODEL,
    contentHash: tebligatSemanticHash,
    chunkContentHash: CHUNKS.tebligat.hash
  });
  assert.equal(state?.isCurrent, true);
  assert.equal(state?.status, SEMANTIC_EMBEDDING_STATUS.READY);

  const search = await store.searchByVector({
    queryVector: [0.98, 0.02, 0.01],
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    limit: 10,
    minSimilarity: -1
  });
  assert.equal(search.status, "available");
  assert.equal(search.results[0]?.chunkId, CHUNKS.tebligat.id);
  assert.ok(search.results[0]?.similarity > 0.99);
  const returnedIds = new Set(search.results.map((result) => result.chunkId));
  assert.equal(returnedIds.has(CHUNKS.pending.id), false);
  assert.equal(returnedIds.has(CHUNKS.staleOnly.id), false);
  assert.equal(returnedIds.has(CHUNKS.inactive.id), false);
  assert.equal(returnedIds.has(CHUNKS.unpublished.id), false);
  assert.equal(semanticScoresFromResults(search.results).get(CHUNKS.tebligat.id), search.results[0]?.similarity);

  const wrongProvider = await store.searchByVector({ queryVector: [1, 0, 0], provider: "wrong-provider", model: MODEL, dimension: DIMENSION, limit: 5 });
  const wrongModel = await store.searchByVector({ queryVector: [1, 0, 0], provider: PROVIDER, model: "wrong-model", dimension: DIMENSION, limit: 5 });
  const wrongDimension = await store.searchByVector({ queryVector: [1, 0], provider: PROVIDER, model: MODEL, dimension: 2, limit: 5 });
  assert.equal(wrongProvider.status, "available");
  assert.equal(wrongProvider.results.length, 0);
  assert.equal(wrongModel.status, "available");
  assert.equal(wrongModel.results.length, 0);
  assert.equal(wrongDimension.status, "available");
  assert.equal(wrongDimension.results.length, 0);

  const invalidSearches = await Promise.all([
    store.searchByVector({ queryVector: [], provider: PROVIDER, model: MODEL, dimension: DIMENSION, limit: 5 }),
    store.searchByVector({ queryVector: [1, Number.NaN, 0], provider: PROVIDER, model: MODEL, dimension: DIMENSION, limit: 5 }),
    store.searchByVector({ queryVector: [1, Number.POSITIVE_INFINITY, 0], provider: PROVIDER, model: MODEL, dimension: DIMENSION, limit: 5 }),
    store.searchByVector({ queryVector: [1, 0], provider: PROVIDER, model: MODEL, dimension: DIMENSION, limit: 5 })
  ]);
  const invalidVectorReasons = invalidSearches.map((result) => {
    assert.equal(result.status, "unavailable");
    return result.reason;
  });

  const candidates = smokeCandidates();
  const lexical = retrieveLegalKnowledgeFromCandidates({
    category: "Tebligat",
    message: "Tebligat geldiğinde hangi kontrol yapılır?",
    candidates,
    config: { maxResults: 3, maxChunksPerDocument: 2, minScore: 1, maxContextCharacters: 3000, candidateLimit: 10 }
  });

  let lexicalStoreCalls = 0;
  const lexicalMode = await retrieveLegalKnowledgeWithSemanticShadow({
    category: "Tebligat",
    message: "Tebligat geldiğinde hangi kontrol yapılır?",
    candidates,
    mode: "lexical",
    queryVector: [1, 0, 0],
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    config: { maxResults: 3, maxChunksPerDocument: 2, minScore: 1, maxContextCharacters: 3000, candidateLimit: 10 }
  }, { semanticStore: countingSemanticStore(store, () => { lexicalStoreCalls += 1; }) });
  assert.deepEqual(lexicalMode.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));

  let presentationStoreCalls = 0;
  const presentation = await retrieveLegalKnowledgeWithSemanticShadow({
    category: "Tebligat",
    message: "Tebligat geldiğinde hangi kontrol yapılır?",
    candidates,
    presentationMode: true,
    mode: "hybrid_shadow",
    queryVector: [1, 0, 0],
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    config: { maxResults: 3, maxChunksPerDocument: 2, minScore: 1, maxContextCharacters: 3000, candidateLimit: 10 }
  }, { semanticStore: countingSemanticStore(store, () => { presentationStoreCalls += 1; }) });
  assert.deepEqual(presentation.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));

  const unavailableShadow = await retrieveLegalKnowledgeWithSemanticShadow({
    category: "Tebligat",
    message: "Tebligat geldiğinde hangi kontrol yapılır?",
    candidates,
    mode: "hybrid_shadow",
    queryVector: [1, 0, 0],
    provider: PROVIDER,
    model: MODEL,
    dimension: DIMENSION,
    config: { maxResults: 3, maxChunksPerDocument: 2, minScore: 1, maxContextCharacters: 3000, candidateLimit: 10 }
  }, { semanticStore: new UnavailableSemanticStore("store_unavailable") });
  assert.deepEqual(unavailableShadow.sources.map((source) => source.chunkId), lexical.sources.map((source) => source.chunkId));
  assert.equal(unavailableShadow.metadata.shadow?.fallbackCategory, "store_unavailable");

  const embeddingRowsAfterUpsert = await countRows(db, Prisma, "KnowledgeChunkEmbedding");

  return {
    embeddingRowsAfterUpsert,
    duplicateRowsForUniqueKey,
    versionRowsForChunk,
    alternateProviderRows,
    topChunkId: search.results[0]?.chunkId ?? "-",
    topSimilarity: Number((search.results[0]?.similarity ?? 0).toFixed(6)),
    wrongProviderResults: wrongProvider.results.length,
    wrongModelResults: wrongModel.results.length,
    wrongDimensionResults: wrongDimension.results.length,
    invalidVectorReasons,
    idempotentEmbeddingCount: embeddingRowsAfterUpsert,
    shadowFallbackOk: unavailableShadow.metadata.shadow?.fallbackCategory === "store_unavailable",
    lexicalStoreSkipped: lexicalStoreCalls === 0,
    presentationStoreSkipped: presentationStoreCalls === 0
  };
}

async function runBackfillSmoke(db: PgClient, Prisma: PrismaNamespace): Promise<BackfillSummary> {
  const { PostgresSemanticStore } = await import("../lib/ai/semantic-store");
  const { runSemanticBackfill } = await import("../lib/ai/semantic-backfill-runner");
  await insertRagQualityFixtures(db, Prisma);
  const source = new PostgresBackfillSource(db, Prisma);
  const store = new PostgresSemanticStore(db as never);
  const baseConfig = {
    executionMode: "mock_write" as const,
    provider: "mock-test",
    model: "deterministic-mock-v1",
    dimension: 8,
    batchSize: 4,
    maxItems: 500,
    maxRetries: 2,
    allowMockWrite: true,
    retrievalMode: "hybrid_shadow" as const
  };

  const firstProvider = new DeterministicMockEmbeddingProvider();
  const first = await runSemanticBackfill({ config: baseConfig, dependencies: { source, provider: firstProvider, store } });
  assert.ok(first.succeeded > 0, "Backfill should write eligible fixture embeddings.");
  assert.equal(first.failed, 0);

  const secondProvider = new DeterministicMockEmbeddingProvider();
  const second = await runSemanticBackfill({ config: baseConfig, dependencies: { source, provider: secondProvider, store } });
  assert.equal(second.storeWriteCount, 0, "Second backfill should be idempotent.");
  assert.equal(secondProvider.callCount, 0, "Ready content should not call the provider again.");

  const changedCandidate = ragQualityCandidates.find((candidate) => !excludedRagQualityChunkIds.includes(candidate.chunkId));
  assert.ok(changedCandidate);
  const oldVersionCount = await countEmbeddingsForChunkProviderModel(db, Prisma, changedCandidate.chunkId, baseConfig.provider, baseConfig.model);
  await db.$executeRaw(Prisma.sql`
    UPDATE "KnowledgeChunk"
    SET "content" = "content" || ' Sentetik stale degisikligi.',
        "contentHash" = ${`changed-${changedCandidate.chunkId}-v2`},
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${changedCandidate.chunkId}
  `);
  const changedProvider = new DeterministicMockEmbeddingProvider();
  const changed = await runSemanticBackfill({ config: baseConfig, dependencies: { source, provider: changedProvider, store } });
  const changedVersionCount = await countEmbeddingsForChunkProviderModel(db, Prisma, changedCandidate.chunkId, baseConfig.provider, baseConfig.model);
  assert.equal(changed.stale, 1);
  assert.equal(changed.storeWriteCount, 1);
  assert.equal(changedVersionCount, oldVersionCount + 1);

  const resumeProvider = new DeterministicMockEmbeddingProvider({ name: "mock-resume", model: "deterministic-mock-resume-v1" });
  const resumeConfig = { ...baseConfig, provider: resumeProvider.name, model: resumeProvider.model };
  const abortController = new AbortController();
  let resumeWrites = 0;
  const abortingStore = {
    readiness: () => store.readiness(),
    getEmbeddingState: (input: Parameters<typeof store.getEmbeddingState>[0]) => store.getEmbeddingState(input),
    getLatestEmbeddingState: (input: Parameters<typeof store.getLatestEmbeddingState>[0]) => store.getLatestEmbeddingState(input),
    upsertEmbedding: async (input: Parameters<typeof store.upsertEmbedding>[0]) => {
      await store.upsertEmbedding(input);
      resumeWrites += 1;
      if (resumeWrites === 1) abortController.abort();
    }
  };
  const partial = await runSemanticBackfill({
    config: resumeConfig,
    dependencies: { source, provider: resumeProvider, store: abortingStore, abortSignal: abortController.signal }
  });
  assert.equal(partial.aborted, true);
  assert.equal(partial.succeeded, 1);
  assert.ok(partial.resumeCursor.retryChunkIds.length > 0);

  const resumedProvider = new DeterministicMockEmbeddingProvider({ name: "mock-resume", model: "deterministic-mock-resume-v1" });
  const resumed = await runSemanticBackfill({
    config: resumeConfig,
    cursor: partial.resumeCursor,
    dependencies: { source, provider: resumedProvider, store }
  });
  assert.equal(partial.succeeded + resumed.succeeded, first.eligible, "Resume should finish all remaining eligible chunks.");
  const firstResumeChunkId = partial.items.find((item) => item.status === "succeeded")?.chunkId;
  assert.ok(firstResumeChunkId);
  const firstResumeRows = await countEmbeddingsForChunkProviderModel(db, Prisma, firstResumeChunkId, resumeConfig.provider, resumeConfig.model);
  assert.equal(firstResumeRows, 1, "Resume must not duplicate an already successful item.");

  const retryCandidate = (await source.getCandidatesByIds?.([changedCandidate.chunkId]))?.[0];
  assert.ok(retryCandidate);
  const retrySource = new ArrayBackfillSource([retryCandidate]);
  const retryProvider = new DeterministicMockEmbeddingProvider({
    name: "mock-retry",
    model: "deterministic-mock-retry-v1",
    transientBatchFailures: 1
  });
  const retry = await runSemanticBackfill({
    config: { ...baseConfig, provider: retryProvider.name, model: retryProvider.model, maxItems: 1 },
    dependencies: { source: retrySource, provider: retryProvider, store }
  });
  assert.equal(retry.succeeded, 1);
  assert.equal(retryProvider.callCount, 2);

  return {
    eligible: first.eligible,
    skipped: first.skipped,
    firstRunWrites: first.storeWriteCount,
    secondRunWrites: second.storeWriteCount,
    secondRunProviderCalls: secondProvider.callCount,
    staleDetected: changed.stale,
    changedChunkWrites: changed.storeWriteCount,
    changedChunkVersionRows: changedVersionCount,
    oldVersionPreserved: changedVersionCount === oldVersionCount + 1,
    resumeFirstRunWrites: partial.storeWriteCount,
    resumeSecondRunWrites: resumed.storeWriteCount,
    resumeSkippedSuccessfulItems: firstResumeRows === 1,
    retryProviderCalls: retryProvider.callCount,
    retrySucceeded: retry.succeeded === 1
  };
}

async function runShadowEvaluationSmoke(db: PgClient, Prisma: PrismaNamespace): Promise<ShadowEvaluationSummary> {
  const { PostgresSemanticStore } = await import("../lib/ai/semantic-store");
  const { runSemanticBackfill } = await import("../lib/ai/semantic-backfill-runner");
  const { evaluateSemanticShadow, evaluateSemanticShadowAcceptance } = await import("../lib/ai/semantic-shadow-evaluation");
  await insertRagQualityFixtures(db, Prisma);
  const source = new PostgresBackfillSource(db, Prisma);
  const store = new PostgresSemanticStore(db as never);
  const provider = new DeterministicMockEmbeddingProvider();
  const backfill = await runSemanticBackfill({
    config: {
      executionMode: "mock_write",
      provider: provider.name,
      model: provider.model,
      dimension: provider.dimension,
      batchSize: 4,
      maxItems: 500,
      maxRetries: 2,
      allowMockWrite: true,
      retrievalMode: "hybrid_shadow"
    },
    dependencies: { source, provider, store }
  });
  assert.equal(backfill.failed, 0);

  const report = await evaluateSemanticShadow({
    cases: ragQualityQueryCases,
    candidates: ragQualityCandidates,
    embedQuery: async (text) => (await provider.embedBatch([text]))[0].embedding,
    semanticSearch: (queryVector) => store.searchByVector({
      queryVector,
      provider: provider.name,
      model: provider.model,
      dimension: provider.dimension,
      limit: 180,
      minSimilarity: 0
    }),
    excludedChunkIds: excludedRagQualityChunkIds
  });
  const acceptance = evaluateSemanticShadowAcceptance(report);
  assert.equal(acceptance.accepted, true, acceptance.gates.filter((gate) => !gate.pass).map((gate) => `${gate.label}: ${gate.actual}`).join("; "));

  const fallback = await evaluateSemanticShadow({
    cases: ragQualityQueryCases.slice(0, 1),
    candidates: ragQualityCandidates,
    embedQuery: async (text) => (await provider.embedBatch([text]))[0].embedding,
    semanticSearch: async () => ({ status: "unavailable", reason: "synthetic_store_failure", results: [], durationMs: 0 }),
    excludedChunkIds: excludedRagQualityChunkIds
  });
  assert.equal(fallback.lexicalFallbackRate, 1);
  assert.deepEqual(fallback.cases[0]?.publicSourceIds, fallback.cases[0]?.lexicalSourceIds);

  return {
    cases: report.caseCount,
    lexicalRecallAt5: report.lexical.recallAt5,
    hybridRecallAt5: report.hybrid.recallAt5,
    lexicalTopSourceAccuracy: report.lexical.topSourceAccuracy,
    hybridTopSourceAccuracy: report.hybrid.topSourceAccuracy,
    lexicalDuplicateRatio: report.lexical.duplicateSameDocumentChunkRatio,
    hybridDuplicateRatio: report.hybrid.duplicateSameDocumentChunkRatio,
    noSourcesAccuracy: report.hybrid.noSourcesAccuracy,
    topSourceChangedRate: report.topSourceChangedRate,
    topSourceOverlapRate: report.topSourceOverlapRate,
    semanticCandidateAvailability: report.semanticCandidateAvailability,
    shadowFailureRate: report.shadowFailureRate,
    lexicalFallbackRate: fallback.lexicalFallbackRate,
    averageLexicalDurationMs: report.averageLexicalDurationMs,
    averageSemanticDurationMs: report.averageSemanticDurationMs,
    averageHybridDurationMs: report.averageHybridDurationMs,
    acceptancePassed: acceptance.accepted
  };
}

type BackfillRow = {
  chunkId: string;
  documentId: string;
  title: string;
  heading: string | null;
  content: string;
  contentHash: string;
  isActive: boolean;
  isPublished: boolean;
  aiUsable: boolean;
  assistantUsable: boolean;
  ragUsable: boolean;
  indexStatus: string;
  deletedAt: Date | string | null;
};

class PostgresBackfillSource implements SemanticBackfillSource {
  constructor(private readonly db: PgClient, private readonly Prisma: PrismaNamespace) {}

  async listCandidates(input: { afterChunkId: string | null; limit: number }) {
    const rows = await this.db.$queryRaw<BackfillRow[]>(this.Prisma.sql`
      SELECT
        c."id" AS "chunkId",
        c."knowledgeDocumentId" AS "documentId",
        d."title",
        c."heading",
        c."content",
        c."contentHash",
        c."isActive",
        d."isPublished",
        d."aiUsable",
        d."assistantUsable",
        d."ragUsable",
        d."indexStatus",
        d."deletedAt"
      FROM "KnowledgeChunk" c
      INNER JOIN "KnowledgeDocument" d ON d."id" = c."knowledgeDocumentId"
      WHERE (${input.afterChunkId}::text IS NULL OR c."id" > ${input.afterChunkId})
      ORDER BY c."id" ASC
      LIMIT ${input.limit}
    `);
    return rows.map(backfillCandidateFromRow);
  }

  async getCandidatesByIds(chunkIds: string[]) {
    const candidates: SemanticBackfillCandidate[] = [];
    for (const chunkId of [...chunkIds].sort((left, right) => left.localeCompare(right))) {
      const rows = await this.db.$queryRaw<BackfillRow[]>(this.Prisma.sql`
        SELECT
          c."id" AS "chunkId",
          c."knowledgeDocumentId" AS "documentId",
          d."title",
          c."heading",
          c."content",
          c."contentHash",
          c."isActive",
          d."isPublished",
          d."aiUsable",
          d."assistantUsable",
          d."ragUsable",
          d."indexStatus",
          d."deletedAt"
        FROM "KnowledgeChunk" c
        INNER JOIN "KnowledgeDocument" d ON d."id" = c."knowledgeDocumentId"
        WHERE c."id" = ${chunkId}
        LIMIT 1
      `);
      if (rows[0]) candidates.push(backfillCandidateFromRow(rows[0]));
    }
    return candidates;
  }
}

class ArrayBackfillSource implements SemanticBackfillSource {
  constructor(private readonly candidates: SemanticBackfillCandidate[]) {}

  async listCandidates(input: { afterChunkId: string | null; limit: number }) {
    return this.candidates.filter((candidate) => !input.afterChunkId || candidate.chunkId > input.afterChunkId).slice(0, input.limit);
  }

  async getCandidatesByIds(chunkIds: string[]) {
    return this.candidates.filter((candidate) => chunkIds.includes(candidate.chunkId));
  }
}

function backfillCandidateFromRow(row: BackfillRow): SemanticBackfillCandidate {
  return {
    ...row,
    deletedAt: row.deletedAt ? (typeof row.deletedAt === "string" ? row.deletedAt : row.deletedAt.toISOString()) : null
  };
}

async function insertRagQualityFixtures(db: PgClient, Prisma: PrismaNamespace) {
  for (const document of ragQualityDocuments) {
    const content = document.chunks.map((chunk) => chunk.content).join("\n\n");
    const deletedAt = document.deletedAt ? new Date(document.deletedAt) : null;
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "KnowledgeDocument" (
        "id", "title", "slug", "summary", "content", "sourceType", "sourceName",
        "language", "version", "confidenceScore", "aiUsable", "seoUsable",
        "assistantUsable", "ragUsable", "isPublished", "embeddingStatus", "indexStatus",
        "tokenCount", "chunkCount", "lastIndexedAt", "deletedAt", "createdAt", "updatedAt"
      ) VALUES (
        ${document.id}, ${document.title}, ${document.slug}, ${document.summary}, ${content},
        ${document.sourceType}::"KnowledgeSourceType", 'Sentetik RAG fixture', 'tr', 'v1',
        ${document.confidenceScore}, ${document.aiUsable}, false, ${document.assistantUsable},
        ${document.ragUsable}, ${document.isPublished}, 'ready', ${document.indexStatus},
        0, ${document.chunks.length}, CURRENT_TIMESTAMP, ${deletedAt}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
    `);
  }

  for (const candidate of ragQualityCandidates) {
    const contentHash = `fixture-${candidate.chunkId}`;
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "KnowledgeChunk" (
        "id", "sourceId", "knowledgeDocumentId", "title", "heading", "content",
        "contentHash", "order", "chunkIndex", "characterCount", "confidenceScore",
        "sourceType", "embeddingStatus", "isActive", "createdAt", "updatedAt"
      ) VALUES (
        ${candidate.chunkId}, NULL, ${candidate.documentId}, ${candidate.title}, ${candidate.heading},
        ${candidate.content}, ${contentHash}, ${candidate.chunkIndex}, ${candidate.chunkIndex},
        ${candidate.content.length}, ${candidate.chunkConfidenceScore},
        ${candidate.sourceType}::"KnowledgeSourceType", 'NOT_STARTED', ${candidate.isActive},
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
    `);
  }
}

async function insertSmokeKnowledgeFixtures(db: PgClient, Prisma: PrismaNamespace) {
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "KnowledgeDocument" (
      "id", "title", "slug", "summary", "content", "sourceType", "sourceName",
      "language", "version", "confidenceScore", "aiUsable", "seoUsable",
      "assistantUsable", "ragUsable", "isPublished", "embeddingStatus", "indexStatus",
      "tokenCount", "chunkCount", "lastIndexedAt", "createdAt", "updatedAt"
    )
    VALUES
      ('pgv_doc_indexed', 'Tebligat kontrolü', 'pgv-tebligat-kontrolu', 'Sentetik tebligat özeti', 'Sentetik tebligat kontrol içeriği.', ${"NOTE"}::"KnowledgeSourceType", 'pgvector smoke fixture', 'tr', 'v1', 90, true, false, true, true, true, 'ready', 'INDEXED', 90, 6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('pgv_doc_unpublished', 'Yayın dışı belge', 'pgv-yayin-disi-belge', 'Sentetik yayın dışı özet', 'Sentetik yayın dışı içerik.', ${"NOTE"}::"KnowledgeSourceType", 'pgvector smoke fixture', 'tr', 'v1', 90, true, false, true, true, false, 'ready', 'INDEXED', 20, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `);

  const rows = [
    [CHUNKS.tebligat.id, "pgv_doc_indexed", "Tebligat kontrolü", "Tebligat kontrolü", "Tebligat tarihi ve belge kontrolü için sentetik smoke metni.", CHUNKS.tebligat.hash, 0, true],
    [CHUNKS.arabuluculuk.id, "pgv_doc_indexed", "Arabuluculuk", "Arabuluculuk", "Arabuluculuk başvurusu için sentetik smoke metni.", CHUNKS.arabuluculuk.hash, 1, true],
    [CHUNKS.belge.id, "pgv_doc_indexed", "Belge yükleme", "Belge yükleme", "Belge yükleme akışı için sentetik smoke metni.", CHUNKS.belge.hash, 2, true],
    [CHUNKS.pending.id, "pgv_doc_indexed", "Pending embedding", "Pending embedding", "Hazır olmayan embedding için sentetik smoke metni.", CHUNKS.pending.hash, 3, true],
    [CHUNKS.staleOnly.id, "pgv_doc_indexed", "Stale embedding", "Stale embedding", "Eski chunk hash kontrolü için sentetik smoke metni.", CHUNKS.staleOnly.hash, 4, true],
    [CHUNKS.inactive.id, "pgv_doc_indexed", "Pasif chunk", "Pasif chunk", "Pasif chunk için sentetik smoke metni.", CHUNKS.inactive.hash, 5, false],
    [CHUNKS.unpublished.id, "pgv_doc_unpublished", "Yayın dışı chunk", "Yayın dışı chunk", "Yayın dışı doküman chunk smoke metni.", CHUNKS.unpublished.hash, 0, true]
  ] as const;

  for (const [id, documentId, title, heading, content, contentHash, index, isActive] of rows) {
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "KnowledgeChunk" (
        "id", "sourceId", "knowledgeDocumentId", "title", "heading", "content",
        "contentHash", "order", "chunkIndex", "characterCount", "confidenceScore",
        "sourceType", "embeddingStatus", "isActive", "createdAt", "updatedAt"
      )
      VALUES (
        ${id}, NULL, ${documentId}, ${title}, ${heading}, ${content},
        ${contentHash}, ${index}, ${index}, ${content.length}, 90,
        ${"NOTE"}::"KnowledgeSourceType", 'NOT_STARTED', ${isActive},
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
    `);
  }
}

function smokeCandidates(): LegalKnowledgeRetrievalCandidate[] {
  return [
    candidate(CHUNKS.tebligat.id, "Tebligat kontrolü", "Tebligat tarihi ve belge kontrolü için sentetik smoke metni.", 0),
    candidate(CHUNKS.arabuluculuk.id, "Arabuluculuk", "Arabuluculuk başvurusu için sentetik smoke metni.", 1),
    candidate(CHUNKS.belge.id, "Belge yükleme", "Belge yükleme akışı için sentetik smoke metni.", 2)
  ];
}

function candidate(chunkId: string, title: string, content: string, chunkIndex: number): LegalKnowledgeRetrievalCandidate {
  return {
    documentId: "pgv_doc_indexed",
    chunkId,
    contentHash: `candidate-${chunkId}`,
    title,
    slug: "pgv-tebligat-kontrolu",
    summary: "Sentetik smoke özeti",
    category: "Smoke",
    tags: ["smoke"],
    sourceType: "NOTE",
    sourceName: "pgvector smoke fixture",
    sourceUrl: null,
    authority: null,
    sourceDate: null,
    chunkIndex,
    heading: title,
    content,
    chunkConfidenceScore: 90,
    documentConfidenceScore: 90,
    isActive: true,
    isPublished: true,
    aiUsable: true,
    assistantUsable: true,
    ragUsable: true,
    indexStatus: "INDEXED",
    deletedAt: null
  };
}

function countingSemanticStore(store: SemanticStore, onSearch: () => void): SemanticStore {
  return {
    readiness: () => store.readiness(),
    upsertEmbedding: (input) => store.upsertEmbedding(input),
    getEmbeddingState: (input) => store.getEmbeddingState(input),
    getLatestEmbeddingState: (input) => store.getLatestEmbeddingState(input),
    searchByVector: (input) => {
      onSearch();
      return store.searchByVector(input);
    }
  };
}

async function appliedMigrationCount(db: PgClient, Prisma: PrismaNamespace) {
  const rows = await db.$queryRaw<Array<{ count: bigint | number | string }>>(Prisma.sql`
    SELECT COUNT(*) AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
  `);
  return toNumber(rows[0]?.count);
}

function expectedPostgresMigrationCount() {
  const migrationsPath = path.join(process.cwd(), "prisma", "postgresql", "migrations");
  return readdirSync(migrationsPath)
    .filter((name) => name !== "migration_lock.toml")
    .filter((name) => statSync(path.join(migrationsPath, name)).isDirectory()).length;
}

async function countRows(db: PgClient, Prisma: PrismaNamespace, tableName: string) {
  const safeTables = new Set(["KnowledgeChunkEmbedding"]);
  if (!safeTables.has(tableName)) throw new Error(`Unsafe table count requested: ${tableName}`);
  const rows = await db.$queryRaw<Array<{ count: bigint | number | string }>>(Prisma.sql`
    SELECT COUNT(*) AS count FROM "KnowledgeChunkEmbedding"
  `);
  return toNumber(rows[0]?.count);
}

async function countEmbeddingsForKey(db: PgClient, Prisma: PrismaNamespace, chunkId: string, provider: string, model: string, contentHash: string) {
  const rows = await db.$queryRaw<Array<{ count: bigint | number | string }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM "KnowledgeChunkEmbedding"
    WHERE "chunkId" = ${chunkId}
      AND "provider" = ${provider}
      AND "model" = ${model}
      AND "contentHash" = ${contentHash}
  `);
  return toNumber(rows[0]?.count);
}

async function countEmbeddingsForChunkProviderModel(db: PgClient, Prisma: PrismaNamespace, chunkId: string, provider: string, model: string) {
  const rows = await db.$queryRaw<Array<{ count: bigint | number | string }>>(Prisma.sql`
    SELECT COUNT(*) AS count
    FROM "KnowledgeChunkEmbedding"
    WHERE "chunkId" = ${chunkId}
      AND "provider" = ${provider}
      AND "model" = ${model}
  `);
  return toNumber(rows[0]?.count);
}

function toNumber(value: bigint | number | string | undefined) {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  return 0;
}

function verifyDockerCleanup() {
  const containers = runCommand("docker", [
    "ps",
    "-a",
    "--filter",
    `name=${CONFIG.containerName}`,
    "--format",
    "{{.Names}}"
  ], { label: "verify container cleanup" }).stdout.trim().split(/\r?\n/).filter(Boolean);
  const volumes = runCommand("docker", [
    "volume",
    "ls",
    "--filter",
    `name=${CONFIG.volumeName}`,
    "--format",
    "{{.Name}}"
  ], { label: "verify volume cleanup" }).stdout.trim().split(/\r?\n/).filter(Boolean);

  assert.equal(containers.includes(CONFIG.containerName), false, "Disposable pgvector container should be removed.");
  assert.equal(volumes.includes(CONFIG.volumeName), false, "Disposable pgvector volume should be removed.");
  return true;
}

function restoreEnv(databaseUrl: string | undefined, directUrl: string | undefined) {
  if (databaseUrl === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = databaseUrl;
  }
  if (directUrl === undefined) {
    delete process.env.DIRECT_URL;
  } else {
    process.env.DIRECT_URL = directUrl;
  }
}

function assertNoSecretLeak(result: CommandResult) {
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(output.includes(CONFIG.dbPassword), false, "Disposable password should not be logged.");
}

function sanitizeOutput(value: string) {
  return value
    .replaceAll(CONFIG.dbPassword, "[redacted-test-password]")
    .replace(/postgresql:\/\/[^@\s]+@127\.0\.0\.1:\d+\/[^\s]+/g, "postgresql://[redacted]@127.0.0.1:[port]/[database]");
}

function printSummary(summary: {
  mode: Mode;
  port: number;
  databaseHost: string;
  dockerImage: string;
  migration: MigrationSummary | null;
  semantic: SemanticSummary | null;
  backfill: BackfillSummary | null;
  shadowEvaluation: ShadowEvaluationSummary | null;
  secondDeployNoop: boolean;
  cleanupVerified: boolean;
  sqliteClientRestored: boolean;
}) {
  console.log("Disposable pgvector smoke summary");
  console.log("=================================");
  console.log(`Mode: ${summary.mode}`);
  console.log(`Image: ${summary.dockerImage}`);
  console.log(`Container: ${CONFIG.containerName}`);
  console.log(`Network: ${CONFIG.networkName}`);
  console.log(`Volume: ${CONFIG.volumeName}`);
  console.log(`Host: ${summary.databaseHost}`);
  console.log(`Port: ${summary.port}`);
  if (summary.migration) {
    console.log(`Applied migrations: ${summary.migration.appliedMigrationCount}`);
    console.log(`pgvector extension: ${summary.migration.extensionOk}`);
    console.log(`Embedding table: ${summary.migration.tableOk}`);
    console.log(`Vector column: ${summary.migration.vectorColumnOk}`);
    console.log(`Unique index: ${summary.migration.uniqueIndexOk}`);
    console.log(`Foreign key: ${summary.migration.foreignKeyOk}`);
    console.log(`Filter index: ${summary.migration.filterIndexOk}`);
    console.log(`ANN index absent: ${summary.migration.annIndexAbsent}`);
  }
  if (summary.semantic) {
    console.log(`Embedding rows after upsert: ${summary.semantic.embeddingRowsAfterUpsert}`);
    console.log(`Duplicate rows for unique key: ${summary.semantic.duplicateRowsForUniqueKey}`);
    console.log(`Version rows for chunk: ${summary.semantic.versionRowsForChunk}`);
    console.log(`Alternate provider rows: ${summary.semantic.alternateProviderRows}`);
    console.log(`Top chunk: ${summary.semantic.topChunkId}`);
    console.log(`Top similarity: ${summary.semantic.topSimilarity}`);
    console.log(`Wrong provider results: ${summary.semantic.wrongProviderResults}`);
    console.log(`Wrong model results: ${summary.semantic.wrongModelResults}`);
    console.log(`Wrong dimension results: ${summary.semantic.wrongDimensionResults}`);
    console.log(`Invalid vector reasons: ${summary.semantic.invalidVectorReasons.join(", ")}`);
    console.log(`Shadow fallback ok: ${summary.semantic.shadowFallbackOk}`);
    console.log(`Lexical store skipped: ${summary.semantic.lexicalStoreSkipped}`);
    console.log(`Presentation store skipped: ${summary.semantic.presentationStoreSkipped}`);
  }
  if (summary.backfill) {
    console.log(`Backfill eligible/skipped: ${summary.backfill.eligible}/${summary.backfill.skipped}`);
    console.log(`Backfill first-run writes: ${summary.backfill.firstRunWrites}`);
    console.log(`Backfill second-run writes: ${summary.backfill.secondRunWrites}`);
    console.log(`Backfill second-run provider calls: ${summary.backfill.secondRunProviderCalls}`);
    console.log(`Backfill stale detected: ${summary.backfill.staleDetected}`);
    console.log(`Backfill changed chunk writes: ${summary.backfill.changedChunkWrites}`);
    console.log(`Backfill changed chunk version rows: ${summary.backfill.changedChunkVersionRows}`);
    console.log(`Backfill old version preserved: ${summary.backfill.oldVersionPreserved}`);
    console.log(`Backfill resume writes: ${summary.backfill.resumeFirstRunWrites}+${summary.backfill.resumeSecondRunWrites}`);
    console.log(`Backfill resume skipped successful items: ${summary.backfill.resumeSkippedSuccessfulItems}`);
    console.log(`Backfill retry provider calls: ${summary.backfill.retryProviderCalls}`);
    console.log(`Backfill retry succeeded: ${summary.backfill.retrySucceeded}`);
  }
  if (summary.shadowEvaluation) {
    console.log(`Shadow cases: ${summary.shadowEvaluation.cases}`);
    console.log(`Shadow lexical/hybrid Recall@5: ${percent(summary.shadowEvaluation.lexicalRecallAt5)} / ${percent(summary.shadowEvaluation.hybridRecallAt5)}`);
    console.log(`Shadow lexical/hybrid top accuracy: ${percent(summary.shadowEvaluation.lexicalTopSourceAccuracy)} / ${percent(summary.shadowEvaluation.hybridTopSourceAccuracy)}`);
    console.log(`Shadow lexical/hybrid duplicate ratio: ${percent(summary.shadowEvaluation.lexicalDuplicateRatio)} / ${percent(summary.shadowEvaluation.hybridDuplicateRatio)}`);
    console.log(`Shadow NO_SOURCES accuracy: ${percent(summary.shadowEvaluation.noSourcesAccuracy)}`);
    console.log(`Shadow top source changed rate: ${percent(summary.shadowEvaluation.topSourceChangedRate)}`);
    console.log(`Shadow top source overlap rate: ${percent(summary.shadowEvaluation.topSourceOverlapRate)}`);
    console.log(`Shadow semantic candidate availability: ${percent(summary.shadowEvaluation.semanticCandidateAvailability)}`);
    console.log(`Shadow failure rate: ${percent(summary.shadowEvaluation.shadowFailureRate)}`);
    console.log(`Shadow lexical fallback rate: ${percent(summary.shadowEvaluation.lexicalFallbackRate)}`);
    console.log(`Shadow average lexical duration: ${summary.shadowEvaluation.averageLexicalDurationMs.toFixed(2)} ms`);
    console.log(`Shadow average semantic duration: ${summary.shadowEvaluation.averageSemanticDurationMs.toFixed(2)} ms`);
    console.log(`Shadow average hybrid total duration: ${summary.shadowEvaluation.averageHybridDurationMs.toFixed(2)} ms`);
    console.log(`Shadow acceptance passed: ${summary.shadowEvaluation.acceptancePassed}`);
  }
  console.log(`Second migration deploy no-op: ${summary.secondDeployNoop}`);
  console.log(`Cleanup verified: ${summary.cleanupVerified}`);
  console.log(`SQLite client restored: ${summary.sqliteClientRestored}`);
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
