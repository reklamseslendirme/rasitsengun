import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PostgresSemanticStore,
  SEMANTIC_EMBEDDING_STATUS,
  UnavailableSemanticStore,
  semanticScoresFromResults,
  vectorToPgLiteral,
  type SemanticStorePrismaClient
} from "../lib/ai/semantic-store";

async function main() {
  testMigrationSql();
  testSchemaRepresentation();
  testRepositorySourceSafety();
  await testUnavailableStore();
  await testPostgresStoreGuardsAndMapping();

  console.log("Semantic store tests passed.");
}

function testMigrationSql() {
  const migration = read("prisma/postgresql/migrations/20260714010000_pgvector_semantic_shadow_storage/migration.sql");
  assert.match(migration, /CREATE EXTENSION IF NOT EXISTS vector/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS "KnowledgeChunkEmbedding"/);
  assert.match(migration, /"embedding" vector NOT NULL/);
  assert.match(migration, /"chunkId", "provider", "model", "contentHash"/);
  assert.match(migration, /FOREIGN KEY \("chunkId"\) REFERENCES "KnowledgeChunk"\("id"\)/);
  assert.doesNotMatch(migration, /hnsw|ivfflat/i);
}

function testSchemaRepresentation() {
  const schema = read("prisma/postgresql/schema.prisma");
  assert.match(schema, /model KnowledgeChunkEmbedding/);
  assert.match(schema, /embedding\s+Unsupported\("vector"\)/);
  assert.match(schema, /@@unique\(\[chunkId, provider, model, contentHash\]\)/);

  const sqliteSchema = read("prisma/schema.prisma");
  assert.doesNotMatch(sqliteSchema, /KnowledgeChunkEmbedding/);
  assert.doesNotMatch(sqliteSchema, /Unsupported\("vector"\)/);
}

function testRepositorySourceSafety() {
  const source = read("lib/ai/semantic-store.ts");
  assert.match(source, /Prisma\.sql/);
  assert.match(source, /e\."provider" = \$\{input\.provider\}/);
  assert.match(source, /e\."model" = \$\{input\.model\}/);
  assert.match(source, /e\."dimension" = \$\{input\.dimension\}/);
  assert.match(source, /e\."chunkContentHash" = c\."contentHash"/);
  assert.doesNotMatch(source, /\$queryRawUnsafe|\$executeRawUnsafe/);
}

async function testUnavailableStore() {
  const store = new UnavailableSemanticStore("not_configured");
  assert.deepEqual(store.readiness(), { available: false, reason: "not_configured" });
  assert.equal(await store.getEmbeddingState({ chunkId: "c1", provider: "openai", model: "m", contentHash: "h" }), null);
  assert.equal((await store.searchByVector({
    queryVector: [1, 0],
    provider: "openai",
    model: "m",
    dimension: 2,
    limit: 5
  })).status, "unavailable");
}

async function testPostgresStoreGuardsAndMapping() {
  let queryCalls = 0;
  let executeCalls = 0;
  const client: SemanticStorePrismaClient = {
    $queryRaw: async () => {
      queryCalls += 1;
      return [{
        chunkId: "chunk_1",
        documentId: "doc_1",
        similarity: 0.82,
        distance: 0.18,
        provider: "openai",
        model: "text-embedding-3-small",
        dimension: 2,
        contentHash: "hash_1"
      }];
    },
    $executeRaw: async () => {
      executeCalls += 1;
      return 1;
    }
  } as SemanticStorePrismaClient;

  const store = new PostgresSemanticStore(client);
  assert.deepEqual(store.readiness(), { available: true });

  const invalidSearch = await store.searchByVector({
    queryVector: [1, Number.NaN],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    limit: 5
  });
  assert.equal(invalidSearch.status, "unavailable");
  assert.equal(queryCalls, 0);

  const search = await store.searchByVector({
    queryVector: [1, 0],
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    limit: 5
  });
  assert.equal(search.status, "available");
  if (search.status === "available") {
    assert.equal(search.results[0].chunkId, "chunk_1");
    assert.equal(search.results[0].similarity, 0.82);
    assert.equal(semanticScoresFromResults(search.results).get("chunk_1"), 0.82);
  }
  assert.equal(queryCalls, 1);

  await store.upsertEmbedding({
    id: "emb_1",
    chunkId: "chunk_1",
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 2,
    contentHash: "semantic_hash",
    chunkContentHash: "chunk_hash",
    embeddingFormatVersion: "semantic-v1",
    embedding: [0.2, 0.8],
    status: SEMANTIC_EMBEDDING_STATUS.READY,
    metadata: { source: "test" }
  });
  assert.equal(executeCalls, 1);

  await assert.rejects(() => store.upsertEmbedding({
    id: "emb_bad",
    chunkId: "chunk_1",
    provider: "openai",
    model: "text-embedding-3-small",
    dimension: 3,
    contentHash: "semantic_hash",
    chunkContentHash: "chunk_hash",
    embeddingFormatVersion: "semantic-v1",
    embedding: [0.2, 0.8],
    status: SEMANTIC_EMBEDDING_STATUS.READY
  }));
  assert.equal(executeCalls, 1);

  assert.equal(vectorToPgLiteral([0.123456789, 1]), "[0.12345679,1]");
}

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), "utf8");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
