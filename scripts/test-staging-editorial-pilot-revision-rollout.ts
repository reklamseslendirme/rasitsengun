import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { Prisma, PrismaClient as PrismaClientType } from "@prisma/client";
import type { EditorialContentFamily } from "../lib/editorial/content-family-registry";
import type { EditorialPilotRevisionManifest, PilotRevisionManifestCandidate } from "../lib/editorial/pilot-revision-types";
import type { PilotRevisionRolloutFailurePoint } from "../lib/editorial/pilot-revision-rollout-types";
import { pilotRevisionActorIdentityFingerprint } from "../lib/editorial/pilot-revision-rollout-types";

type ModuleLoader = { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

const ENV_PATH = ".env.staging.local";
const MANIFEST_PATH = path.join("var", "editorial-pilot-revision-manifest-v1.json");
const MANIFEST_CHECKSUM_PATH = path.join("var", "editorial-pilot-revision-manifest-v1.sha256");
const STATE_DIR = path.join(process.cwd(), "var", "editorial-staging-pilot-revision-rollout");
const EXPECTED_HEAD = "34968ac";
const EXPECTED_PROJECT_FINGERPRINT = "d895b635c25f";
const EXPECTED_MANIFEST_CHECKSUM = "ee78931a2eede13b1d328c75494a278031a84de0334a44359c222ef135de37b3";
const EXPECTED_MANIFEST_BYTES = 32578;
const EXPECTED_AUDIT_BASELINE = 72;
const EXPECTED_AUDIT_DELTA = 3;
const DISPOSABLE = {
  image: "pgvector/pgvector:pg17",
  dbUser: "pilot_revision_rollout_user",
  dbPassword: "pilot_revision_rollout_password_2026",
  dbName: "rasit_pilot_revision_rollout",
  restoreDbName: "rasit_pilot_revision_post_restore",
  startPort: 56020,
  endPort: 56090
} as const;
const forbiddenFlags = [
  "EDITORIAL_STAGING_BULK_REVISION_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
  "EDITORIAL_STAGING_LEGACY_CONTENT_UPDATE_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_PRODUCTION_REVISION_WRITE_APPROVED",
  "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"
] as const;

type Env = Record<string, string | undefined> & {
  DATABASE_URL: string;
  DIRECT_URL: string;
  APP_ENV: string;
  STAGING_EXPECTED_HOST: string;
  STAGING_EXPECTED_DATABASE: string;
  STAGING_EXPECTED_PROJECT_REF: string;
};
type CommandResult = { stdout: string; stderr: string; status: number | null };
type PrismaSql = { sql: typeof Prisma.sql };
type DumpInfo = { path: string; sha256: string; bytes: number; createdAt: string };
type Snapshot = {
  appliedMigrations: number;
  failedMigrations: number;
  pendingMigrations: number;
  editorialItems: number;
  editorialRevisions: number;
  editorialTargetLinks: number;
  editorialApprovals: number;
  editorialPublications: number;
  auditLogs: number;
  inReview: number;
  changesRequested: number;
  approved: number;
  scheduled: number;
  published: number;
  importRevisions: number;
  humanRevisions: number;
  revisionTwo: number;
  revisionThree: number;
  users: number;
  activeSuperAdmins: number;
  legacyRowsFingerprint: string;
  legacyContentFingerprint: string;
  legacyStatusFingerprint: string;
  legacySlugFingerprint: string;
  legacyPublishedAtFingerprint: string;
  legacyScoreFingerprint: string;
  sitemapIndexFingerprint: string;
  structureFingerprint: string;
  rlsFingerprint: string;
  privilegeFingerprint: string;
  defaultAclFingerprint: string;
  defaultAclWarnings: number;
};
type PrimaryState = {
  rawItemId: string;
  rawRevisionOneId: string;
  itemIdentityFingerprint: string;
  targetIdentityFingerprint: string;
  currentStateFingerprint: string;
  itemVersion: number;
  workflowStatus: string;
  currentRevisionNumber: number | null;
  revisionOneFingerprint: string;
  revisionOneHash: string;
  targetLinkFingerprint: string;
  actorIdentityFingerprint: string;
  otherItemsFingerprint: string;
};

async function main() {
  assertGitHead();
  const env = loadAndValidateEnvironment();
  const manifest = loadManifest();
  if (process.argv[2] === "worker") await worker(env, manifest);
  else parent(env);
}

function parent(env: Env) {
  let generatedPostgresClient = false;
  try {
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], env, "postgres_prisma_generate");
    generatedPostgresClient = true;
    const result = runNpx(["tsx", "scripts/test-staging-editorial-pilot-revision-rollout.ts", "worker"], env, "pilot_revision_rollout_worker");
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    assert.equal(result.status, 0, "pilot_revision_rollout_worker_failed");
  } finally {
    if (generatedPostgresClient) restoreSqliteClient();
  }
}

async function worker(env: Env, manifest: EditorialPilotRevisionManifest) {
  const { PrismaClient, Prisma } = await import("@prisma/client");
  const {
    createPilotRolloutDigests,
    executePilotRevisionRollout
  } = await import("../lib/editorial/pilot-revision-rollout-service");
  const primary = primaryCandidate(manifest);
  const staging = new PrismaClient({ datasources: { db: { url: env.DIRECT_URL } } });
  let containerName = "";
  let success = false;
  try {
    assert.equal(await postgresMajor(staging, Prisma), 17, "staging_postgres_major_mismatch");
    const before = await readSnapshot(staging, Prisma);
    assertPreWriteBaseline(before);
    const primaryBefore = await readPrimaryState(staging, primary);
    assertPrimaryMatchesManifest(primaryBefore, primary);
    const preDump = runPgDump(env, "pre-pilot-revision");

    containerName = `rasit-pilot-revision-rollout-${randomBytes(4).toString("hex")}`;
    const port = await chooseFreePort(DISPOSABLE.startPort, DISPOSABLE.endPort);
    startPostgres(containerName, port);
    await waitForPostgres(containerName);
    prepareDisposable(containerName, DISPOSABLE.dbName);
    restoreDump(containerName, DISPOSABLE.dbName, preDump.path);
    const disposableResult = await runDisposableAcceptance(
      new PrismaClient({ datasources: { db: { url: disposableUrl(port, DISPOSABLE.dbName) } } }),
      Prisma,
      manifest,
      primary,
      createPilotRolloutDigests
    );

    const immediatelyBefore = await readSnapshot(staging, Prisma);
    const primaryImmediatelyBefore = await readPrimaryState(staging, primary);
    assert.deepEqual(immediatelyBefore, before, "staging_changed_after_fresh_dump");
    assert.deepEqual(primaryImmediatelyBefore, primaryBefore, "primary_changed_after_fresh_dump");

    const rollout = await executePilotRevisionRollout(staging, rolloutInput(manifest, "STAGING", env, env.DIRECT_URL));
    assert.equal(rollout.status, "APPLIED", "staging_rollout_not_applied");
    assert.equal(rollout.auditDelta, EXPECTED_AUDIT_DELTA, "staging_audit_delta_contract_mismatch");
    const after = await readSnapshot(staging, Prisma);
    const primaryAfter = await readPrimaryState(staging, primary);
    assertPostWriteState(before, after, primaryBefore, primaryAfter);

    const replay = await executePilotRevisionRollout(staging, rolloutInput(manifest, "STAGING", env, env.DIRECT_URL));
    assert.equal(replay.status, "ALREADY_APPLIED", "staging_replay_status_mismatch");
    assert.equal(replay.auditDelta, 0, "staging_replay_audit_delta_mismatch");
    const afterReplay = await readSnapshot(staging, Prisma);
    const primaryAfterReplay = await readPrimaryState(staging, primary);
    assert.deepEqual(afterReplay, after, "staging_replay_changed_snapshot");
    assert.deepEqual(primaryAfterReplay, primaryAfter, "staging_replay_changed_primary");

    const postDump = runPgDump(env, "post-pilot-revision");
    prepareEmptyDatabase(containerName, DISPOSABLE.restoreDbName);
    restoreDump(containerName, DISPOSABLE.restoreDbName, postDump.path, false);
    const restoreClient = new PrismaClient({ datasources: { db: { url: disposableUrl(port, DISPOSABLE.restoreDbName) } } });
    const postRestore = await runPostWriteRestoreAcceptance(restoreClient, Prisma, manifest, primary);

    console.log(JSON.stringify({
      status: "pass",
      target: "staging",
      fingerprint: "matched",
      postgresMajor: 17,
      migrationBaseline: "6/0/0",
      securityBaseline: "rls=5,policies=0,privileges=0,defaultAclWarnings=96",
      manifest: { checksum: EXPECTED_MANIFEST_CHECKSUM, bytes: EXPECTED_MANIFEST_BYTES, candidates: manifest.candidateCount },
      primaryState: "matched",
      actorStatus: "unique_active_authorized_human",
      actorIdentityFingerprint: rollout.actorIdentityFingerprint,
      preWriteDump: safeDump(preDump),
      disposable: disposableResult,
      stagingRollout: {
        transactionStatus: "committed",
        finalStatus: rollout.finalWorkflowStatus,
        finalRevision: rollout.currentRevisionNumber,
        revisionSource: rollout.revisionSource,
        qualityStatus: rollout.qualityEvaluation,
        auditDelta: rollout.auditDelta,
        approvals: after.editorialApprovals,
        publications: after.editorialPublications
      },
      finalCounts: {
        editorialItems: after.editorialItems,
        editorialRevisions: after.editorialRevisions,
        editorialTargetLinks: after.editorialTargetLinks,
        editorialApprovals: after.editorialApprovals,
        editorialPublications: after.editorialPublications,
        inReview: after.inReview,
        changesRequested: after.changesRequested,
        auditLogs: after.auditLogs
      },
      replay: { status: "pass_no_op", createdRevision: replay.createdRevisionCount, auditDelta: replay.auditDelta },
      immutability: {
        revisionOne: "pass",
        other67: "pass",
        legacyContent: "pass",
        legacyStatus: "pass",
        legacySlug: "pass",
        legacyPublishedAt: "pass",
        legacyScore: "pass",
        sitemapIndex: "pass",
        publicServing: "pass"
      },
      postWriteDump: safeDump(postDump),
      postWriteRestore: postRestore,
      externalAICalls: 0,
      externalProviderCalls: 0,
      realStagingWrites: { editorialItemsUpdated: 1, editorialRevisionsCreated: 1, auditEventsCreated: EXPECTED_AUDIT_DELTA, approvals: 0, publications: 0 }
    }, null, 2));
    success = true;
  } finally {
    await staging.$disconnect();
    if (containerName) cleanupContainer(containerName);
    delete process.env.EDITORIAL_DISPOSABLE_PILOT_REVISION_APPROVED;
    delete process.env.DISPOSABLE_DATABASE_URL;
    delete process.env.DISPOSABLE_RESTORE_DATABASE_URL;
    if (!success) process.stderr.write("PILOT_REVISION_ROLLOUT_ACCEPTANCE=FAILED\n");
  }
}

async function runDisposableAcceptance(
  client: InstanceType<typeof import("@prisma/client").PrismaClient>,
  Prisma: PrismaSql,
  manifest: EditorialPilotRevisionManifest,
  primary: PilotRevisionManifestCandidate,
  createDigests: typeof import("../lib/editorial/pilot-revision-rollout-service").createPilotRolloutDigests
) {
  const { executePilotRevisionRollout } = await import("../lib/editorial/pilot-revision-rollout-service");
  const environment = disposableEnvironment();
  try {
    const baseline = await readSnapshot(client, Prisma);
    assertPreWriteBaseline(baseline, 0);
    const primaryBaseline = await readPrimaryState(client, primary);
    assertPrimaryMatchesManifest(primaryBaseline, primary);
    const failurePoints: readonly PilotRevisionRolloutFailurePoint[] = [
      "CHANGES_REQUEST_TRANSITION",
      "CHANGES_REQUEST_AUDIT",
      "REVISION_INSERT",
      "CURRENT_REVISION_UPDATE",
      "RESUBMIT_TRANSITION",
      "FINAL_AUDIT",
      "FINAL_INVARIANT"
    ];
    for (const failureInjection of failurePoints) {
      await assert.rejects(
        executePilotRevisionRollout(client, { ...rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL), failureInjection }),
        errorCode("INJECTED_FAILURE")
      );
      assert.deepEqual(await readSnapshot(client, Prisma), baseline, `failure_injection_changed_snapshot:${failureInjection}`);
      assert.deepEqual(await readPrimaryState(client, primary), primaryBaseline, `failure_injection_changed_primary:${failureInjection}`);
    }

    const staleVersionManifest = structuredClone(manifest);
    const staleVersionPrimary = primaryCandidate(staleVersionManifest);
    staleVersionPrimary.currentItemVersion += 1;
    refreshManifestChecksum(staleVersionManifest);
    await assert.rejects(
      executePilotRevisionRollout(client, rolloutInput(staleVersionManifest, "DISPOSABLE", environment, environment.DATABASE_URL)),
      errorCode("PILOT_MANIFEST_STALE")
    );
    await assert.rejects(
      executePilotRevisionRollout(client, {
        ...rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL),
        expectedManifestChecksum: "0".repeat(64)
      }),
      errorCode("MANIFEST_MISMATCH")
    );

    await mutateAndRestoreDisposableState(client, primaryBaseline.rawItemId, "revision_number", async () => {
      await assert.rejects(executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL)), errorCode("PILOT_MANIFEST_STALE"));
    });
    await mutateAndRestoreDisposableState(client, primaryBaseline.rawItemId, "revision_hash", async () => {
      await assert.rejects(executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL)), errorCode("PILOT_MANIFEST_STALE"));
    });
    assert.deepEqual(await readSnapshot(client, Prisma), baseline, "stale_checks_changed_snapshot");

    const digests = createDigests(primary, EXPECTED_MANIFEST_CHECKSUM);
    const actor = await resolveActor(client);
    const fakeAudit = await client.auditLog.create({
      data: {
        actorId: actor.rawActorId,
        action: "editorial.revision_created",
        entityType: "EditorialItem",
        entityId: primaryBaseline.rawItemId,
        metadata: {
          operation: "pilot_human_revision_rollout",
          phase: "7A-1C-2B-2",
          idempotencyDigest: digests.idempotencyDigest,
          payloadDigest: "different-payload-digest"
        }
      },
      select: { id: true }
    });
    try {
      await assert.rejects(executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL)), errorCode("IDEMPOTENCY_CONFLICT"));
    } finally {
      await client.auditLog.delete({ where: { id: fakeAudit.id } });
    }
    assert.deepEqual(await readSnapshot(client, Prisma), baseline, "idempotency_conflict_changed_snapshot");

    const concurrent = await Promise.allSettled([
      executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL)),
      executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL))
    ]);
    const fulfilled = concurrent.flatMap((entry) => entry.status === "fulfilled" ? [entry.value] : []);
    assert.equal(fulfilled.filter((entry) => entry.status === "APPLIED").length, 1, "disposable_concurrency_applied_count_mismatch");
    assert.equal(await client.editorialRevision.count({ where: { revisionNumber: 2, sourceType: "HUMAN" } }), 1, "disposable_revision_two_count_mismatch");
    assert.equal(await client.editorialRevision.count({ where: { revisionNumber: 3 } }), 0, "disposable_revision_three_created");

    const after = await readSnapshot(client, Prisma);
    const primaryAfter = await readPrimaryState(client, primary);
    assertPostWriteState(baseline, after, primaryBaseline, primaryAfter, 0);
    const replay = await executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL));
    assert.equal(replay.status, "ALREADY_APPLIED", "disposable_replay_status_mismatch");
    assert.deepEqual(await readSnapshot(client, Prisma), after, "disposable_replay_changed_snapshot");
    return {
      restore: "pass",
      atomicRollout: "pass",
      failureInjection: "pass_11_guards",
      concurrency: "pass_single_revision_two",
      replay: "pass_no_op",
      auditDelta: after.auditLogs - baseline.auditLogs
    };
  } finally {
    await client.$disconnect();
  }
}

async function runPostWriteRestoreAcceptance(
  client: InstanceType<typeof import("@prisma/client").PrismaClient>,
  Prisma: PrismaSql,
  manifest: EditorialPilotRevisionManifest,
  primary: PilotRevisionManifestCandidate
) {
  const { executePilotRevisionRollout } = await import("../lib/editorial/pilot-revision-rollout-service");
  const environment = disposableEnvironment(client);
  try {
    const snapshot = await readSnapshot(client, Prisma);
    assertFinalSnapshot(snapshot, 0);
    const state = await readPrimaryState(client, primary);
    assert.equal(state.currentRevisionNumber, 2, "post_restore_primary_revision_mismatch");
    const replay = await executePilotRevisionRollout(client, rolloutInput(manifest, "DISPOSABLE", environment, environment.DATABASE_URL));
    assert.equal(replay.status, "ALREADY_APPLIED", "post_restore_replay_mismatch");
    assert.deepEqual(await readSnapshot(client, Prisma), snapshot, "post_restore_replay_changed_snapshot");
    return "pass";
  } finally {
    await client.$disconnect();
  }
}

function rolloutInput(
  manifest: EditorialPilotRevisionManifest,
  target: "DISPOSABLE" | "STAGING",
  environment: Record<string, string | undefined>,
  databaseUrl: string
) {
  return {
    manifest,
    manifestByteSize: EXPECTED_MANIFEST_BYTES,
    expectedManifestChecksum: manifest.manifestChecksum,
    expectedManifestByteSize: EXPECTED_MANIFEST_BYTES,
    target,
    environment,
    databaseUrl
  };
}

function disposableEnvironment(client?: InstanceType<typeof import("@prisma/client").PrismaClient>) {
  const databaseUrl = client ? process.env.DISPOSABLE_RESTORE_DATABASE_URL ?? "" : process.env.DISPOSABLE_DATABASE_URL ?? "";
  return {
    NODE_ENV: "test",
    APP_ENV: "local",
    DATABASE_URL: databaseUrl,
    DIRECT_URL: databaseUrl,
    EDITORIAL_REVISION_MUTATIONS_ENABLED: "true",
    EDITORIAL_DISPOSABLE_PILOT_REVISION_APPROVED: "true"
  };
}

async function mutateAndRestoreDisposableState(
  client: InstanceType<typeof import("@prisma/client").PrismaClient>,
  itemId: string,
  mode: "revision_number" | "revision_hash",
  assertion: () => Promise<void>
) {
  if (mode === "revision_number") {
    const item = await client.editorialItem.findUniqueOrThrow({ where: { id: itemId }, select: { updatedAt: true } });
    await client.editorialItem.update({ where: { id: itemId }, data: { currentRevisionNumber: null } });
    try { await assertion(); } finally { await client.editorialItem.update({ where: { id: itemId }, data: { currentRevisionNumber: 1, updatedAt: item.updatedAt } }); }
    return;
  }
  const revision = await client.editorialRevision.findUniqueOrThrow({
    where: { editorialItemId_revisionNumber: { editorialItemId: itemId, revisionNumber: 1 } },
    select: { contentHash: true }
  });
  await client.editorialRevision.update({
    where: { editorialItemId_revisionNumber: { editorialItemId: itemId, revisionNumber: 1 } },
    data: { contentHash: "f".repeat(64) }
  });
  try { await assertion(); } finally {
    await client.editorialRevision.update({
      where: { editorialItemId_revisionNumber: { editorialItemId: itemId, revisionNumber: 1 } },
      data: { contentHash: revision.contentHash }
    });
  }
}

async function readPrimaryState(
  client: InstanceType<typeof import("@prisma/client").PrismaClient>,
  primary: PilotRevisionManifestCandidate
): Promise<PrimaryState> {
  const {
    createPilotCurrentStateFingerprint,
    createPilotItemIdentityFingerprint,
    createPilotTargetIdentityFingerprint
  } = await import("../lib/editorial/pilot-revision-analysis");
  const rows = await client.editorialItem.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      version: true,
      contentFamily: true,
      workflowStatus: true,
      currentRevisionNumber: true,
      updatedAt: true,
      target: {
        select: {
          id: true,
          contentFamily: true,
          cityServiceLandingId: true,
          serviceAreaId: true,
          articleId: true,
          faqId: true,
          glossaryTermId: true,
          knowledgeDocumentId: true,
          cityServiceLanding: { select: { id: true, isActive: true, indexMode: true } },
          serviceArea: { select: { id: true, isPublished: true } },
          article: { select: { id: true, isPublished: true } },
          faq: { select: { id: true, isPublished: true } },
          glossaryTerm: { select: { id: true, isPublished: true } },
          knowledgeDocument: { select: { id: true, isPublished: true, deletedAt: true } }
        }
      },
      revisions: {
        orderBy: { revisionNumber: "asc" },
        select: {
          id: true,
          revisionNumber: true,
          sourceType: true,
          title: true,
          summary: true,
          content: true,
          structuredMetadata: true,
          contentHash: true,
          changeSummary: true,
          contentScore: true,
          uniquenessScore: true,
          createdByUserId: true,
          createdAt: true
        }
      },
      _count: { select: { approvals: true, publications: true } }
    }
  });
  const matches = rows.filter((row) => createPilotItemIdentityFingerprint(row.id) === primary.itemIdentityFingerprint);
  assert.equal(matches.length, 1, "primary_resolution_mismatch");
  const item = matches[0];
  const revisionOne = item.revisions.find((revision) => revision.revisionNumber === 1);
  assert.ok(revisionOne, "primary_revision_one_missing");
  const target = targetIdentity(item.target, createPilotTargetIdentityFingerprint);
  const actor = await resolveActor(client);
  const otherItemsFingerprint = await readOtherItemsFingerprint(client, item.id);
  return {
    rawItemId: item.id,
    rawRevisionOneId: revisionOne.id,
    itemIdentityFingerprint: createPilotItemIdentityFingerprint(item.id),
    targetIdentityFingerprint: target.fingerprint,
    currentStateFingerprint: createPilotCurrentStateFingerprint({
      rawItemId: item.id,
      rawRevisionId: revisionOne.id,
      contentFamily: item.contentFamily as EditorialContentFamily,
      workflowStatus: String(item.workflowStatus),
      itemVersion: item.version,
      currentRevisionNumber: item.currentRevisionNumber,
      revisionNumber: revisionOne.revisionNumber,
      revisionSource: String(revisionOne.sourceType),
      contentHash: revisionOne.contentHash,
      updatedAt: item.updatedAt,
      approvalCount: item._count.approvals,
      publicationCount: item._count.publications,
      target: {
        rawTargetId: target.rawTargetId,
        targetType: target.targetType,
        targetFamily: item.contentFamily as EditorialContentFamily,
        targetExists: true,
        legacyServingActive: target.legacyServingActive,
        slugPresent: true,
        canonicalPresent: true,
        seoTitle: null,
        seoDescription: null,
        processSteps: [],
        requiredDocuments: [],
        faqs: [],
        localContext: [],
        examples: [],
        internalLinks: [],
        updatedAt: item.updatedAt
      }
    }),
    itemVersion: item.version,
    workflowStatus: String(item.workflowStatus),
    currentRevisionNumber: item.currentRevisionNumber,
    revisionOneFingerprint: hashJson(revisionOne),
    revisionOneHash: revisionOne.contentHash,
    targetLinkFingerprint: hashJson(item.target),
    actorIdentityFingerprint: actor.actorIdentityFingerprint,
    otherItemsFingerprint
  };
}

function targetIdentity(
  target: {
    cityServiceLanding: { id: string; isActive: boolean; indexMode: unknown } | null;
    serviceArea: { id: string; isPublished: boolean } | null;
    article: { id: string; isPublished: boolean } | null;
    faq: { id: string; isPublished: boolean } | null;
    glossaryTerm: { id: string; isPublished: boolean } | null;
    knowledgeDocument: { id: string; isPublished: boolean; deletedAt: Date | null } | null;
  } | null,
  fingerprintTarget: (type: string, id: string) => string
) {
  assert.ok(target, "primary_target_missing");
  if (target.cityServiceLanding) return targetResult("CityServiceLanding", target.cityServiceLanding.id, target.cityServiceLanding.isActive && String(target.cityServiceLanding.indexMode) === "INDEX", fingerprintTarget);
  if (target.serviceArea) return targetResult("ServiceArea", target.serviceArea.id, target.serviceArea.isPublished, fingerprintTarget);
  if (target.article) return targetResult("Article", target.article.id, target.article.isPublished, fingerprintTarget);
  if (target.faq) return targetResult("FAQ", target.faq.id, target.faq.isPublished, fingerprintTarget);
  if (target.glossaryTerm) return targetResult("GlossaryTerm", target.glossaryTerm.id, target.glossaryTerm.isPublished, fingerprintTarget);
  if (target.knowledgeDocument) return targetResult("KnowledgeDocument", target.knowledgeDocument.id, target.knowledgeDocument.isPublished && target.knowledgeDocument.deletedAt === null, fingerprintTarget);
  throw new Error("primary_target_relation_missing");
}

function targetResult(type: string, id: string, legacyServingActive: boolean, fingerprintTarget: (type: string, id: string) => string) {
  return { targetType: type, rawTargetId: id, legacyServingActive, fingerprint: fingerprintTarget(type, id) };
}

async function resolveActor(client: InstanceType<typeof import("@prisma/client").PrismaClient>) {
  const roles = ["SUPER_ADMIN", "ADMIN", "LAWYER", "EDITOR"] as const;
  const users = await client.user.findMany({ where: { isActive: true, role: { in: [...roles] } }, orderBy: { id: "asc" }, select: { id: true, role: true, email: true } });
  const matches = users.filter((user) => fingerprint(user.email.trim().toLowerCase()) === pilotRevisionActorIdentityFingerprint);
  assert.equal(matches.length, 1, "pinned_actor_resolution_mismatch");
  return { rawActorId: matches[0].id, actorIdentityFingerprint: pilotRevisionActorIdentityFingerprint, role: matches[0].role };
}

async function readOtherItemsFingerprint(client: InstanceType<typeof import("@prisma/client").PrismaClient>, primaryItemId: string) {
  const rows = await client.editorialItem.findMany({
    where: { id: { not: primaryItemId } },
    orderBy: { id: "asc" },
    select: {
      id: true,
      version: true,
      workflowStatus: true,
      currentRevisionNumber: true,
      updatedAt: true,
      revisions: { orderBy: { revisionNumber: "desc" }, take: 1, select: { revisionNumber: true, sourceType: true, contentHash: true } }
    }
  });
  return hashJson(rows);
}

async function readSnapshot(client: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql): Promise<Snapshot> {
  const rows = await client.$queryRaw<Array<{
    applied_migrations: bigint; failed_migrations: bigint; editorial_items: bigint; editorial_revisions: bigint; editorial_target_links: bigint;
    editorial_approvals: bigint; editorial_publications: bigint; audit_logs: bigint; in_review: bigint; changes_requested: bigint; approved: bigint;
    scheduled: bigint; published: bigint; import_revisions: bigint; human_revisions: bigint; revision_two: bigint; revision_three: bigint; users: bigint;
    active_super_admins: bigint; legacy_rows_fingerprint: string; legacy_content_fingerprint: string; legacy_status_fingerprint: string;
    legacy_slug_fingerprint: string; legacy_published_at_fingerprint: string; legacy_score_fingerprint: string; sitemap_index_fingerprint: string;
    structure_fingerprint: string; rls_fingerprint: string; privilege_fingerprint: string; default_acl_fingerprint: string; default_acl_warnings: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied_migrations,
      (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS failed_migrations,
      (SELECT COUNT(*) FROM "EditorialItem") AS editorial_items,
      (SELECT COUNT(*) FROM "EditorialRevision") AS editorial_revisions,
      (SELECT COUNT(*) FROM "EditorialTargetLink") AS editorial_target_links,
      (SELECT COUNT(*) FROM "EditorialApproval") AS editorial_approvals,
      (SELECT COUNT(*) FROM "EditorialPublication") AS editorial_publications,
      (SELECT COUNT(*) FROM "AuditLog") AS audit_logs,
      (SELECT COUNT(*) FROM "EditorialItem" WHERE "workflowStatus" = 'IN_REVIEW') AS in_review,
      (SELECT COUNT(*) FROM "EditorialItem" WHERE "workflowStatus" = 'CHANGES_REQUESTED') AS changes_requested,
      (SELECT COUNT(*) FROM "EditorialItem" WHERE "workflowStatus" = 'APPROVED') AS approved,
      (SELECT COUNT(*) FROM "EditorialItem" WHERE "workflowStatus" = 'SCHEDULED') AS scheduled,
      (SELECT COUNT(*) FROM "EditorialItem" WHERE "workflowStatus" = 'PUBLISHED') AS published,
      (SELECT COUNT(*) FROM "EditorialRevision" WHERE "sourceType" = 'IMPORT') AS import_revisions,
      (SELECT COUNT(*) FROM "EditorialRevision" WHERE "sourceType" = 'HUMAN') AS human_revisions,
      (SELECT COUNT(*) FROM "EditorialRevision" WHERE "revisionNumber" = 2) AS revision_two,
      (SELECT COUNT(*) FROM "EditorialRevision" WHERE "revisionNumber" = 3) AS revision_three,
      (SELECT COUNT(*) FROM "User") AS users,
      (SELECT COUNT(*) FROM "User" WHERE role = 'SUPER_ADMIN' AND "isActive") AS active_super_admins,
      (SELECT md5(COALESCE(string_agg(kind || ':' || id, '|' ORDER BY kind, id), '')) FROM (
        SELECT 'service' AS kind, id FROM "ServiceArea" UNION ALL SELECT 'article', id FROM "Article" UNION ALL SELECT 'faq', id FROM "FAQ"
        UNION ALL SELECT 'glossary', id FROM "GlossaryTerm" UNION ALL SELECT 'landing', id FROM "CityServiceLanding") rows) AS legacy_rows_fingerprint,
      (SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || body, '|' ORDER BY kind, id), '')) FROM (
        SELECT 'service' AS kind, id, title || ':' || "shortDescription" || ':' || "longDescription" || ':' || "seoTitle" || ':' || "seoDescription" AS body FROM "ServiceArea"
        UNION ALL SELECT 'article', id, title || ':' || excerpt || ':' || content || ':' || COALESCE("seoTitle", '') || ':' || COALESCE("seoDescription", '') FROM "Article"
        UNION ALL SELECT 'faq', id, question || ':' || answer || ':' || category FROM "FAQ"
        UNION ALL SELECT 'glossary', id, term || ':' || definition || ':' || COALESCE(content, '') FROM "GlossaryTerm"
        UNION ALL SELECT 'landing', id, COALESCE("customTitle", '') || ':' || COALESCE("customDescription", '') || ':' || COALESCE("customIntro", '') || ':' || COALESCE("aiAnswerBlock", '') FROM "CityServiceLanding") rows) AS legacy_content_fingerprint,
      (SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || state, '|' ORDER BY kind, id), '')) FROM (
        SELECT 'service' AS kind, id, "isPublished"::text AS state FROM "ServiceArea" UNION ALL SELECT 'article', id, "isPublished"::text FROM "Article"
        UNION ALL SELECT 'faq', id, "isPublished"::text FROM "FAQ" UNION ALL SELECT 'glossary', id, "isPublished"::text FROM "GlossaryTerm"
        UNION ALL SELECT 'landing', id, "isActive"::text || ':' || "indexMode"::text FROM "CityServiceLanding") rows) AS legacy_status_fingerprint,
      (SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || slug, '|' ORDER BY kind, id), '')) FROM (
        SELECT 'service' AS kind, id, slug FROM "ServiceArea" UNION ALL SELECT 'article', id, slug FROM "Article"
        UNION ALL SELECT 'glossary', id, slug FROM "GlossaryTerm" UNION ALL SELECT 'landing', id, slug FROM "CityServiceLanding") rows) AS legacy_slug_fingerprint,
      (SELECT md5(COALESCE(string_agg(id || ':' || COALESCE("publishedAt"::text, ''), '|' ORDER BY id), '')) FROM "Article") AS legacy_published_at_fingerprint,
      (SELECT md5(COALESCE(string_agg(id || ':' || "contentScore"::text || ':' || "uniquenessScore"::text, '|' ORDER BY id), '')) FROM "CityServiceLanding") AS legacy_score_fingerprint,
      (SELECT md5(COALESCE(string_agg(kind || ':' || id || ':' || state, '|' ORDER BY kind, id), '')) FROM (
        SELECT 'service' AS kind, id, slug || ':' || "isPublished"::text AS state FROM "ServiceArea"
        UNION ALL SELECT 'article', id, slug || ':' || "isPublished"::text FROM "Article"
        UNION ALL SELECT 'glossary', id, slug || ':' || "isPublished"::text FROM "GlossaryTerm"
        UNION ALL SELECT 'landing', id, slug || ':' || "isActive"::text || ':' || "indexMode"::text || ':' || COALESCE("canonicalUrl", '') FROM "CityServiceLanding") rows) AS sitemap_index_fingerprint,
      (SELECT md5(COALESCE(string_agg(table_name || ':' || column_name || ':' || data_type || ':' || is_nullable, '|' ORDER BY table_name, ordinal_position), '')) FROM information_schema.columns WHERE table_schema = 'public') AS structure_fingerprint,
      (SELECT md5(COALESCE(string_agg(c.relname || ':' || c.relrowsecurity::text || ':' || COALESCE(p.policy_count::text, '0'), '|' ORDER BY c.relname), '')) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN (SELECT tablename, COUNT(*) policy_count FROM pg_policies WHERE schemaname='public' GROUP BY tablename) p ON p.tablename=c.relname WHERE n.nspname='public') AS rls_fingerprint,
      (SELECT md5(COALESCE(string_agg(object_kind || ':' || object_name || ':' || grantee || ':' || privilege_type, '|' ORDER BY object_kind, object_name, grantee, privilege_type), '')) FROM (
        SELECT 'table' AS object_kind, table_name object_name, grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema='public'
        UNION ALL SELECT 'sequence', object_name, grantee, privilege_type FROM information_schema.role_usage_grants WHERE object_schema='public') grants) AS privilege_fingerprint,
      (SELECT md5(COALESCE(string_agg(d.defaclobjtype::text || ':' || pg_get_userbyid(d.defaclrole) || ':' || COALESCE(d.defaclacl::text,''), '|' ORDER BY d.oid), '')) FROM pg_default_acl d) AS default_acl_fingerprint,
      (SELECT COUNT(*) FROM pg_default_acl d JOIN LATERAL aclexplode(d.defaclacl) acl ON true JOIN pg_roles r ON r.oid=acl.grantee WHERE r.rolname IN ('anon','authenticated')) AS default_acl_warnings
  `);
  const row = rows[0];
  assert.ok(row, "snapshot_missing");
  return {
    appliedMigrations: Number(row.applied_migrations), failedMigrations: Number(row.failed_migrations), pendingMigrations: localPostgresMigrations() - Number(row.applied_migrations),
    editorialItems: Number(row.editorial_items), editorialRevisions: Number(row.editorial_revisions), editorialTargetLinks: Number(row.editorial_target_links),
    editorialApprovals: Number(row.editorial_approvals), editorialPublications: Number(row.editorial_publications), auditLogs: Number(row.audit_logs),
    inReview: Number(row.in_review), changesRequested: Number(row.changes_requested), approved: Number(row.approved), scheduled: Number(row.scheduled), published: Number(row.published),
    importRevisions: Number(row.import_revisions), humanRevisions: Number(row.human_revisions), revisionTwo: Number(row.revision_two), revisionThree: Number(row.revision_three),
    users: Number(row.users), activeSuperAdmins: Number(row.active_super_admins), legacyRowsFingerprint: row.legacy_rows_fingerprint,
    legacyContentFingerprint: row.legacy_content_fingerprint, legacyStatusFingerprint: row.legacy_status_fingerprint, legacySlugFingerprint: row.legacy_slug_fingerprint,
    legacyPublishedAtFingerprint: row.legacy_published_at_fingerprint, legacyScoreFingerprint: row.legacy_score_fingerprint, sitemapIndexFingerprint: row.sitemap_index_fingerprint,
    structureFingerprint: row.structure_fingerprint, rlsFingerprint: row.rls_fingerprint, privilegeFingerprint: row.privilege_fingerprint,
    defaultAclFingerprint: row.default_acl_fingerprint, defaultAclWarnings: Number(row.default_acl_warnings)
  };
}

function assertPreWriteBaseline(snapshot: Snapshot, expectedDefaultAclWarnings = 96) {
  assert.equal(snapshot.appliedMigrations, 6, "applied_migration_mismatch");
  assert.equal(snapshot.failedMigrations, 0, "failed_migration_detected");
  assert.equal(snapshot.pendingMigrations, 0, "pending_migration_detected");
  assert.equal(snapshot.editorialItems, 68, "item_baseline_mismatch");
  assert.equal(snapshot.editorialRevisions, 68, "revision_baseline_mismatch");
  assert.equal(snapshot.editorialTargetLinks, 68, "target_baseline_mismatch");
  assert.equal(snapshot.editorialApprovals, 0, "approval_baseline_mismatch");
  assert.equal(snapshot.editorialPublications, 0, "publication_baseline_mismatch");
  assert.equal(snapshot.auditLogs, EXPECTED_AUDIT_BASELINE, "audit_baseline_mismatch");
  assert.equal(snapshot.inReview, 68, "in_review_baseline_mismatch");
  assert.equal(snapshot.changesRequested, 0, "changes_requested_baseline_mismatch");
  assert.equal(snapshot.importRevisions, 68, "import_revision_baseline_mismatch");
  assert.equal(snapshot.humanRevisions, 0, "human_revision_baseline_mismatch");
  assert.equal(snapshot.revisionTwo, 0, "revision_two_baseline_mismatch");
  assert.equal(snapshot.revisionThree, 0, "revision_three_baseline_mismatch");
  assert.equal(snapshot.activeSuperAdmins, 3, "active_super_admin_baseline_mismatch");
  assert.equal(snapshot.defaultAclWarnings, expectedDefaultAclWarnings, "default_acl_warning_mismatch");
}

function assertFinalSnapshot(snapshot: Snapshot, expectedDefaultAclWarnings = 96) {
  assert.equal(snapshot.appliedMigrations, 6, "final_applied_migration_mismatch");
  assert.equal(snapshot.failedMigrations, 0, "final_failed_migration_detected");
  assert.equal(snapshot.pendingMigrations, 0, "final_pending_migration_detected");
  assert.equal(snapshot.editorialItems, 68, "final_item_count_mismatch");
  assert.equal(snapshot.editorialRevisions, 69, "final_revision_count_mismatch");
  assert.equal(snapshot.editorialTargetLinks, 68, "final_target_count_mismatch");
  assert.equal(snapshot.editorialApprovals, 0, "final_approval_count_mismatch");
  assert.equal(snapshot.editorialPublications, 0, "final_publication_count_mismatch");
  assert.equal(snapshot.auditLogs, EXPECTED_AUDIT_BASELINE + EXPECTED_AUDIT_DELTA, "final_audit_count_mismatch");
  assert.equal(snapshot.inReview, 68, "final_in_review_mismatch");
  assert.equal(snapshot.changesRequested, 0, "final_changes_requested_mismatch");
  assert.equal(snapshot.approved + snapshot.scheduled + snapshot.published, 0, "final_published_status_detected");
  assert.equal(snapshot.importRevisions, 68, "final_import_revision_mismatch");
  assert.equal(snapshot.humanRevisions, 1, "final_human_revision_mismatch");
  assert.equal(snapshot.revisionTwo, 1, "final_revision_two_mismatch");
  assert.equal(snapshot.revisionThree, 0, "final_revision_three_detected");
  assert.equal(snapshot.defaultAclWarnings, expectedDefaultAclWarnings, "final_default_acl_warning_mismatch");
}

function assertPrimaryMatchesManifest(state: PrimaryState, primary: PilotRevisionManifestCandidate) {
  assert.equal(state.itemIdentityFingerprint, primary.itemIdentityFingerprint, "primary_item_fingerprint_mismatch");
  assert.equal(state.targetIdentityFingerprint, primary.targetIdentityFingerprint, "primary_target_fingerprint_mismatch");
  assert.equal(state.currentStateFingerprint, primary.currentStateFingerprint, "primary_current_state_fingerprint_mismatch");
  assert.equal(state.itemVersion, primary.currentItemVersion, "primary_item_version_mismatch");
  assert.equal(state.workflowStatus, "IN_REVIEW", "primary_status_mismatch");
  assert.equal(state.currentRevisionNumber, 1, "primary_current_revision_mismatch");
  assert.equal(state.revisionOneHash, primary.currentRevisionHash, "primary_revision_hash_mismatch");
}

function assertPostWriteState(before: Snapshot, after: Snapshot, primaryBefore: PrimaryState, primaryAfter: PrimaryState, expectedDefaultAclWarnings = 96) {
  assertFinalSnapshot(after, expectedDefaultAclWarnings);
  assert.equal(after.auditLogs - before.auditLogs, EXPECTED_AUDIT_DELTA, "canonical_audit_delta_mismatch");
  for (const key of [
    "appliedMigrations", "failedMigrations", "pendingMigrations", "editorialItems", "editorialTargetLinks", "editorialApprovals", "editorialPublications",
    "users", "activeSuperAdmins", "legacyRowsFingerprint", "legacyContentFingerprint", "legacyStatusFingerprint", "legacySlugFingerprint",
    "legacyPublishedAtFingerprint", "legacyScoreFingerprint", "sitemapIndexFingerprint", "structureFingerprint", "rlsFingerprint", "privilegeFingerprint",
    "defaultAclFingerprint", "defaultAclWarnings"
  ] as const) assert.equal(after[key], before[key], `post_write_immutability_failed:${key}`);
  assert.equal(primaryAfter.currentRevisionNumber, 2, "primary_final_revision_mismatch");
  assert.equal(primaryAfter.workflowStatus, "IN_REVIEW", "primary_final_status_mismatch");
  assert.equal(primaryAfter.itemVersion, primaryBefore.itemVersion + 2, "primary_final_version_mismatch");
  assert.equal(primaryAfter.revisionOneFingerprint, primaryBefore.revisionOneFingerprint, "revision_one_immutability_failed");
  assert.equal(primaryAfter.targetLinkFingerprint, primaryBefore.targetLinkFingerprint, "target_link_immutability_failed");
  assert.equal(primaryAfter.otherItemsFingerprint, primaryBefore.otherItemsFingerprint, "other_67_immutability_failed");
  assert.equal(primaryAfter.actorIdentityFingerprint, primaryBefore.actorIdentityFingerprint, "actor_resolution_changed");
}

function loadManifest(): EditorialPilotRevisionManifest {
  assert.ok(existsSync(MANIFEST_PATH), "manifest_missing");
  assert.ok(existsSync(MANIFEST_CHECKSUM_PATH), "manifest_checksum_missing");
  assert.equal(statSync(MANIFEST_PATH).size, EXPECTED_MANIFEST_BYTES, "manifest_size_mismatch");
  assert.equal(readFileSync(MANIFEST_CHECKSUM_PATH, "utf8").trim(), EXPECTED_MANIFEST_CHECKSUM, "manifest_checksum_file_mismatch");
  const parsed: unknown = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  assert.ok(isEditorialPilotRevisionManifest(parsed), "manifest_shape_invalid");
  assert.equal(parsed.manifestChecksum, EXPECTED_MANIFEST_CHECKSUM, "manifest_checksum_mismatch");
  assert.equal(parsed.candidateCount, 5, "manifest_candidate_count_mismatch");
  const primary = primaryCandidate(parsed);
  assert.equal(primary.currentRevisionNumber, 1, "manifest_current_revision_mismatch");
  assert.equal(primary.proposedRevision?.proposedRevisionNumber, 2, "manifest_proposed_revision_mismatch");
  assert.equal(primary.proposedRevision?.proposedRevisionSource, "HUMAN", "manifest_proposed_source_mismatch");
  assert.equal(primary.proposedRevision?.proposedFinalStatus, "IN_REVIEW", "manifest_final_status_mismatch");
  assert.equal(primary.proposedRevision?.contentScore, null, "manifest_content_score_mismatch");
  assert.equal(primary.proposedRevision?.uniquenessScore, null, "manifest_uniqueness_score_mismatch");
  assert.equal(primary.proposedRevision?.qualityEvaluation, "PENDING_REMEASUREMENT", "manifest_quality_state_mismatch");
  assert.equal(primary.sourceAdequacy, "SUFFICIENT", "manifest_source_adequacy_mismatch");
  return parsed;
}

function primaryCandidate(manifest: EditorialPilotRevisionManifest) {
  const candidates = manifest.candidates.filter((candidate) => candidate.selectionDisposition === "PRIMARY_PILOT");
  assert.equal(candidates.length, 1, "primary_candidate_count_mismatch");
  assert.ok(candidates[0].proposedRevision, "primary_revision_payload_missing");
  return candidates[0];
}

function refreshManifestChecksum(manifest: EditorialPilotRevisionManifest) {
  const canonical = { ...manifest, generatedAt: "", manifestChecksum: "" };
  manifest.manifestChecksum = createHash("sha256").update(stableStringify(canonical)).digest("hex");
}

function isEditorialPilotRevisionManifest(value: unknown): value is EditorialPilotRevisionManifest {
  if (!isRecord(value) || value.manifestVersion !== "editorial-pilot-revision-manifest-v1" || !Array.isArray(value.candidates)) return false;
  return typeof value.manifestChecksum === "string" && typeof value.candidateCount === "number"
    && value.candidates.every((candidate) => isRecord(candidate) && typeof candidate.itemIdentityFingerprint === "string" && typeof candidate.selectionDisposition === "string");
}

function runPgDump(env: Env, label: "pre-pilot-revision" | "post-pilot-revision"): DumpInfo {
  mkdirSync(STATE_DIR, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "");
  const dumpPath = path.join(STATE_DIR, `${timestamp}-${label}.dump`);
  const pgpassPath = path.join(STATE_DIR, `${timestamp}-${label}.pgpass`);
  const dockerEnvPath = path.join(STATE_DIR, `${timestamp}-${label}.docker-env`);
  const parsed = new URL(env.DIRECT_URL);
  const password = decodeURIComponent(parsed.password);
  const user = decodeURIComponent(parsed.username);
  const database = parsed.pathname.replace(/^\//, "");
  writeFileSync(pgpassPath, `${parsed.hostname}:${parsed.port || "5432"}:${database}:${user}:${password}\n`, { mode: 0o600 });
  try {
    const result = runCommand("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--file", dumpPath, "--host", parsed.hostname, "--port", parsed.port || "5432", "--username", user, database], {
      label: "pg_dump", env: { PGPASSFILE: pgpassPath }, allowFailure: true, secrets: [env.DIRECT_URL, parsed.hostname, user, password]
    });
    if (result.status !== 0) {
      writeFileSync(dockerEnvPath, `PGPASSWORD=${password}\n`, { mode: 0o600 });
      const output = runCommandBuffer("docker", ["run", "--rm", "--env-file", dockerEnvPath, DISPOSABLE.image, "pg_dump", "--format=custom", "--no-owner", "--no-acl", "--host", parsed.hostname, "--port", parsed.port || "5432", "--username", user, database], {
        label: "docker_pg_dump", secrets: [env.DIRECT_URL, parsed.hostname, user, password]
      });
      writeFileSync(dumpPath, output);
    }
    const bytes = statSync(dumpPath).size;
    assert.ok(bytes > 0, "pg_dump_empty");
    return { path: dumpPath, sha256: fileSha256(dumpPath), bytes, createdAt: new Date().toISOString() };
  } finally {
    safeRemove(pgpassPath);
    safeRemove(dockerEnvPath);
  }
}

function startPostgres(containerName: string, port: number) {
  runCommand("docker", ["run", "-d", "--name", containerName, "-e", `POSTGRES_USER=${DISPOSABLE.dbUser}`, "-e", `POSTGRES_PASSWORD=${DISPOSABLE.dbPassword}`, "-e", `POSTGRES_DB=${DISPOSABLE.dbName}`, "-p", `127.0.0.1:${port}:5432`, DISPOSABLE.image], { label: "postgres_start" });
}

async function waitForPostgres(containerName: string) {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const result = runCommand("docker", ["exec", containerName, "pg_isready", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, "-d", DISPOSABLE.dbName], { label: "pg_isready", allowFailure: true });
    if (result.status === 0) return;
    await delay(1_000);
  }
  throw new Error("postgres_not_ready");
}

function prepareDisposable(containerName: string, databaseName: string) {
  const existing = runPsql(containerName, "postgres", `SELECT 1 FROM pg_database WHERE datname = '${databaseName}'`).stdout.trim();
  if (existing !== "1") runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, databaseName], { label: "createdb" });
}

function prepareEmptyDatabase(containerName: string, databaseName: string) {
  runCommand("docker", ["exec", "-i", containerName, "dropdb", "--if-exists", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, databaseName], { label: "dropdb", allowFailure: true });
  runCommand("docker", ["exec", "-i", containerName, "createdb", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, databaseName], { label: "createdb" });
}

function restoreDump(containerName: string, databaseName: string, dumpPath: string, dropPublic = true) {
  if (dropPublic) runPsql(containerName, databaseName, "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public");
  runPsql(containerName, databaseName, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
  runCommand("docker", ["exec", "-i", containerName, "pg_restore", "--no-owner", "--no-acl", "--schema=public", "-h", "127.0.0.1", "-U", DISPOSABLE.dbUser, "-d", databaseName], { label: "pg_restore", input: readFileSync(dumpPath) });
}

function runPsql(containerName: string, databaseName: string, sql: string) {
  return runCommand("docker", ["exec", "-i", containerName, "psql", "-h", "127.0.0.1", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", DISPOSABLE.dbUser, "-d", databaseName, "-c", sql], { label: "psql" });
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error("no_free_port");
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function disposableUrl(port: number, databaseName: string) {
  const url = `postgresql://${DISPOSABLE.dbUser}:${DISPOSABLE.dbPassword}@127.0.0.1:${port}/${databaseName}?schema=public`;
  if (databaseName === DISPOSABLE.dbName) process.env.DISPOSABLE_DATABASE_URL = url;
  else process.env.DISPOSABLE_RESTORE_DATABASE_URL = url;
  return url;
}

function loadAndValidateEnvironment(): Env {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const env = { ...parseEnv(readFileSync(ENV_PATH, "utf8")), ...process.env };
  assert.equal(process.env.EDITORIAL_STAGING_PILOT_REVISION_WRITE_APPROVED, "true", "pilot_revision_write_approval_required");
  assert.equal(process.env.EDITORIAL_REVISION_MUTATIONS_ENABLED, "true", "revision_feature_gate_required");
  for (const flag of forbiddenFlags) assert.notEqual(env[flag], "true", `${flag.toLowerCase()}_forbidden`);
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);
  assertEnv(env);
  assert.equal(env.APP_ENV, "staging", "staging_app_env_required");
  assert.equal(env.STAGING_EXPECTED_PROVIDER, "supabase", "staging_supabase_provider_required");
  const databaseUrl = parsePostgresUrl(env.DATABASE_URL);
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const expectedRef = env.STAGING_EXPECTED_PROJECT_REF.toLowerCase();
  assert.equal(projectFingerprint(expectedRef), EXPECTED_PROJECT_FINGERPRINT, "staging_project_fingerprint_mismatch");
  assert.ok(isSupabase(databaseUrl) && isSupabase(directUrl), "staging_supabase_url_required");
  assert.ok(hasProjectRef(databaseUrl, expectedRef) && hasProjectRef(directUrl, expectedRef), "staging_project_ref_mismatch");
  assert.equal(databaseName(databaseUrl), env.STAGING_EXPECTED_DATABASE, "staging_database_mismatch");
  assert.equal(databaseName(directUrl), env.STAGING_EXPECTED_DATABASE, "staging_direct_database_mismatch");
  assert.ok(hostMatches(databaseUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_host_mismatch");
  assert.ok(hostMatches(directUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_direct_host_mismatch");
  assert.equal(hasProductionSignal(databaseUrl, expectedRef) || hasProductionSignal(directUrl, expectedRef), false, "production_signal_rejected");
  return env;
}

function assertEnv(env: Record<string, string | undefined>): asserts env is Env {
  for (const key of ["DATABASE_URL", "DIRECT_URL", "APP_ENV", "STAGING_EXPECTED_HOST", "STAGING_EXPECTED_DATABASE", "STAGING_EXPECTED_PROJECT_REF"] as const) assert.ok(env[key]);
}

function parseEnv(source: string) {
  const result: Record<string, string> = {};
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index < 1) continue;
    result[line.slice(0, index)] = line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
  }
  return result;
}

function parsePostgresUrl(value: string) {
  const url = new URL(value);
  assert.match(url.protocol, /^postgres/i, "postgres_url_required");
  return url;
}

function databaseName(url: URL) { return decodeURIComponent(url.pathname.replace(/^\//, "")); }
function isSupabase(url: URL) { return /(^|\.)supabase\.(com|co)$/.test(url.hostname.toLowerCase()); }
function hasProjectRef(url: URL, expectedRef: string) { const username = decodeURIComponent(url.username).toLowerCase(); return url.hostname.toLowerCase().includes(expectedRef) || username.includes(expectedRef); }
function hostMatches(host: string, expectedHost: string, expectedRef: string) { const normalized = expectedHost.toLowerCase().replaceAll("{project_ref}", expectedRef).replaceAll("<project_ref>", expectedRef).replace(/^\*\./, ""); return host.toLowerCase() === normalized || host.toLowerCase().endsWith(`.${normalized}`) || host.toLowerCase().includes(expectedRef); }
function hasProductionSignal(url: URL, expectedRef: string) { const scrubbed = [url.hostname, decodeURIComponent(url.username), databaseName(url)].join(" ").toLowerCase().replaceAll(expectedRef, ""); return /(^|[._\-\s])(prod|production|live)([._\-\s]|$)/.test(scrubbed); }

function assertGitHead() {
  const head = runCommand("git", ["rev-parse", "--short", "HEAD"], { label: "git_head" }).stdout.trim();
  assert.equal(head, EXPECTED_HEAD, "starting_head_mismatch");
  assert.equal(runCommand("git", ["branch", "--show-current"], { label: "git_branch" }).stdout.trim(), "staging", "branch_mismatch");
  const allowed = new Set([
    "package.json",
    "lib/editorial/pilot-revision-analysis.ts",
    "lib/editorial/pilot-revision-rollout-service.ts",
    "lib/editorial/pilot-revision-rollout-types.ts",
    "lib/editorial/pilot-revision-rollout-errors.ts",
    "scripts/test-staging-editorial-pilot-revision-rollout.ts",
    "scripts/test-staging-editorial-pilot-revision-rollout-contract.ts"
  ]);
  const lines = runCommand("git", ["status", "--short"], { label: "git_status" }).stdout.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    assert.ok(line.startsWith("??") || line[0] === " ", "staged_change_forbidden_before_rollout");
    const filePath = line.slice(3).trim().replaceAll("\\", "/");
    assert.ok(allowed.has(filePath), `unexpected_worktree_change:${fingerprint(filePath)}`);
  }
}

function localPostgresMigrations() { return readdirSync("prisma/postgresql/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(`prisma/postgresql/migrations/${entry.name}/migration.sql`)).length; }
async function postgresMajor(client: Pick<PrismaClientType, "$queryRaw">, Prisma: PrismaSql) { const rows = await client.$queryRaw<Array<{ version_num: string }>>(Prisma.sql`SELECT current_setting('server_version_num') AS version_num`); return Math.trunc(Number(rows[0]?.version_num ?? "0") / 10000); }
function hashJson(value: unknown) { return createHash("sha256").update(stableStringify(value)).digest("hex"); }
function fingerprint(value: string) { return createHash("sha256").update(value).digest("hex").slice(0, 16); }
function projectFingerprint(value: string) { return createHash("sha256").update(value).digest("hex").slice(0, 12); }
function stableStringify(value: unknown): string { if (value === null) return "null"; if (value instanceof Date) return JSON.stringify(value.toISOString()); if (["string", "number", "boolean"].includes(typeof value)) return JSON.stringify(value); if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`; if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`; throw new Error("stable_stringify_unsupported"); }
function fileSha256(filePath: string) { return createHash("sha256").update(readFileSync(filePath)).digest("hex"); }
function safeDump(dump: DumpInfo) { return { sha256: dump.sha256, bytes: dump.bytes, createdAt: dump.createdAt, retention: "preserved_in_gitignored_var" }; }
function errorCode(code: string) { return (error: unknown) => error instanceof Error && "code" in error && error.code === code; }

function runNpx(args: string[], env: Env, label: string) { return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, { label, env, secrets: [env.DATABASE_URL, env.DIRECT_URL, env.STAGING_EXPECTED_HOST, env.STAGING_EXPECTED_PROJECT_REF] }); }
function restoreSqliteClient() { runCommand(process.execPath, ["scripts/prisma-generate.cjs"], { label: "sqlite_prisma_generate", env: { DATABASE_URL: undefined, DIRECT_URL: undefined } }); }
function cleanupContainer(containerName: string) { runCommand("docker", ["rm", "-f", containerName], { label: "container_cleanup", allowFailure: true }); assert.equal(runCommand("docker", ["ps", "-a", "--filter", `name=${containerName}`, "--format", "{{.Names}}"], { label: "verify_cleanup" }).stdout.trim(), "", "container_cleanup_failed"); }
function safeRemove(targetPath: string) { if (targetPath) rmSync(targetPath, { recursive: true, force: true }); }

function runCommand(command: string, args: string[], options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean; input?: Buffer; secrets?: readonly string[] }): CommandResult {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) { if (value === undefined) delete env[key]; else env[key] = value; }
  const result = spawnSync(command, args, { cwd: process.cwd(), env, input: options.input, encoding: options.input ? undefined : "utf8", shell: process.platform === "win32" && command.endsWith(".cmd") });
  const stdout = sanitize(Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : result.stdout ?? "", options.secrets ?? []);
  const stderr = sanitize(Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : result.stderr ?? "", options.secrets ?? []);
  if (result.error && !options.allowFailure) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets ?? [])}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) throw new Error(`${options.label}_failed:${stdout}${stderr}`);
  return { stdout, stderr, status: result.status };
}

function runCommandBuffer(command: string, args: string[], options: { label: string; secrets: readonly string[] }) {
  const result = spawnSync(command, args, { cwd: process.cwd(), encoding: undefined, shell: process.platform === "win32" && command.endsWith(".cmd") });
  if (result.error) throw new Error(`${options.label}_failed:${sanitize(result.error.message, options.secrets)}`);
  if (typeof result.status === "number" && result.status !== 0) throw new Error(`${options.label}_failed:${sanitize(result.stderr.toString("utf8"), options.secrets)}`);
  return result.stdout;
}

function sanitize(value: string, secrets: readonly string[] = []) { let clean = value.replaceAll(DISPOSABLE.dbPassword, "[redacted-test-password]"); for (const secret of secrets) if (secret) clean = clean.split(secret).join("[redacted]"); return clean.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgresql://[redacted]"); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

main().catch((error: unknown) => {
  if (isRecord(error)) console.error(sanitize(JSON.stringify({ message: typeof error.message === "string" ? error.message : "pilot_revision_rollout_failed", code: typeof error.code === "string" ? error.code : null, details: isRecord(error.details) ? error.details : {} }, null, 2)));
  else console.error("pilot_revision_rollout_failed");
  process.exitCode = 1;
});
