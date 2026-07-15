import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { AppointmentType, CaseStatus, Prisma, PrismaClient, Role } from "@prisma/client";
import { getRetrievalFeatureMode } from "../lib/ai/retrieval-mode";
import { convertLeadToAppointmentRecord, convertLeadToCaseRecord, convertLeadToClientRecord } from "../lib/workflows/lead-conversion";
import { canTransitionTaskStatus } from "../lib/workflows/integrity";

const ENV_PATH = ".env.staging.local";
const EXPECTED_MIGRATIONS = [
  "20260621100000_init",
  "20260713010000_legal_knowledge_center",
  "20260713020000_knowledge_document_chunking",
  "20260714010000_pgvector_semantic_shadow_storage"
] as const;

type SafeSummary = {
  projectRefFingerprint: string;
  migrations: number;
  seed: { serviceAreas: number; cities: number; users: number };
  workflow: {
    leadConversion: boolean;
    duplicateConversion: boolean;
    appointment: boolean;
    taskTransition: boolean;
    rollback: boolean;
    ownership: boolean;
    audit: boolean;
    foreignKeyFailure: boolean;
    uniqueFailure: boolean;
  };
  concurrency: { fulfilled: number; clientCount: number };
  pgvector: { insertRead: boolean; indexPresent: boolean; retrievalMode: string };
  cleanup: { remainingSyntheticRecords: number };
};

async function main() {
  const env = loadAndValidateEnvironment();
  process.env.DATABASE_URL = env.DIRECT_URL;
  process.env.DIRECT_URL = env.DIRECT_URL;
  process.env.APP_ENV = "staging";
  process.env.SEED_PROFILE = "staging";
  process.env.PRESENTATION_MODE = "false";

  const prisma = new PrismaClient();
  const marker = `staging_accept_${Date.now()}_${randomBytes(4).toString("hex")}`;
  let summary: SafeSummary | null = null;

  try {
    const preflight = await validateRemotePreconditions(prisma);
    const workflow = await runWorkflowSmoke(prisma, marker);
    const pgvector = await runPgvectorSmoke(prisma, marker);
    summary = {
      projectRefFingerprint: createHash("sha256").update(env.STAGING_EXPECTED_PROJECT_REF).digest("hex").slice(0, 12),
      migrations: preflight.migrations,
      seed: preflight.seed,
      workflow: workflow.workflow,
      concurrency: workflow.concurrency,
      pgvector,
      cleanup: { remainingSyntheticRecords: -1 }
    };
  } finally {
    try {
      const remainingSyntheticRecords = await cleanupSyntheticRecords(prisma, marker);
      if (summary) summary.cleanup.remainingSyntheticRecords = remainingSyntheticRecords;
    } finally {
      await prisma.$disconnect();
    }
  }

  assert.ok(summary, "staging_acceptance_summary_missing");
  assert.equal(summary.cleanup.remainingSyntheticRecords, 0, "staging_acceptance_cleanup_incomplete");
  console.log(JSON.stringify(summary, null, 2));
}

function loadAndValidateEnvironment() {
  assert.ok(existsSync(ENV_PATH), "staging_env_missing");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env = { ...process.env, ...fileEnv } as NodeJS.ProcessEnv & Record<string, string>;
  const required = [
    "DATABASE_URL",
    "DIRECT_URL",
    "STAGING_EXPECTED_HOST",
    "STAGING_EXPECTED_DATABASE",
    "STAGING_EXPECTED_PROJECT_REF"
  ] as const;
  for (const key of required) assert.ok(env[key], `staging_env_missing_${key.toLowerCase()}`);

  assert.equal(env.APP_ENV, "staging", "staging_app_env_required");
  assert.equal(env.STAGING_EXPECTED_PROVIDER, "supabase", "staging_supabase_provider_required");
  assert.equal(env.STAGING_DATABASE_DISPOSABLE_CONFIRMED, "true", "staging_disposable_confirmation_required");
  assert.equal(env.STAGING_BACKUP_OR_PITR_CONFIRMED, "true", "staging_backup_confirmation_required");
  assert.equal(env.STAGING_REMOTE_MIGRATION_APPROVED, "true", "staging_remote_approval_required");
  assert.equal(env.SEED_PROFILE, "staging", "staging_seed_profile_required");
  assert.equal(env.PRESENTATION_MODE, "false", "presentation_mode_must_be_disabled");

  const databaseUrl = parsePostgresUrl(env.DATABASE_URL);
  const directUrl = parsePostgresUrl(env.DIRECT_URL);
  const expectedRef = env.STAGING_EXPECTED_PROJECT_REF.toLowerCase();
  const expectedDatabase = env.STAGING_EXPECTED_DATABASE;
  assert.ok(isSupabase(databaseUrl) && isSupabase(directUrl), "staging_supabase_url_required");
  assert.ok(hasProjectRef(databaseUrl, expectedRef) && hasProjectRef(directUrl, expectedRef), "staging_project_ref_mismatch");
  assert.equal(databaseName(databaseUrl), expectedDatabase, "staging_database_name_mismatch");
  assert.equal(databaseName(directUrl), expectedDatabase, "staging_direct_database_name_mismatch");
  assert.ok(hostMatches(databaseUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_database_host_mismatch");
  assert.ok(hostMatches(directUrl.hostname, env.STAGING_EXPECTED_HOST, expectedRef), "staging_direct_host_mismatch");
  assert.equal(hasProductionSignal(databaseUrl, expectedRef) || hasProductionSignal(directUrl, expectedRef), false, "production_signal_rejected");

  return env;
}

async function validateRemotePreconditions(prisma: PrismaClient) {
  const migrations = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
    SELECT migration_name, finished_at, rolled_back_at
    FROM "_prisma_migrations"
    ORDER BY migration_name
  `;
  assert.equal(migrations.length, EXPECTED_MIGRATIONS.length, "staging_migration_count_mismatch");
  assert.deepEqual(migrations.map((item) => item.migration_name), [...EXPECTED_MIGRATIONS], "staging_migration_names_mismatch");
  assert.ok(migrations.every((item) => item.finished_at && !item.rolled_back_at), "staging_failed_migration_detected");

  const vector = await prisma.$queryRaw<Array<{ version: string; schema: string; resolved: boolean }>>`
    SELECT e.extversion AS version, n.nspname AS schema, to_regtype('vector') IS NOT NULL AS resolved
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector'
  `;
  assert.equal(vector[0]?.version, "0.8.2", "staging_vector_version_mismatch");
  assert.equal(vector[0]?.schema, "extensions", "staging_vector_schema_mismatch");
  assert.equal(vector[0]?.resolved, true, "staging_vector_type_unresolved");

  const seed = {
    serviceAreas: await prisma.serviceArea.count(),
    cities: await prisma.city.count(),
    users: await prisma.user.count()
  };
  assert.equal(seed.serviceAreas, 52, "staging_service_area_count_mismatch");
  assert.equal(seed.cities, 81, "staging_city_count_mismatch");
  const users = await prisma.user.findMany({ select: { email: true } });
  assert.ok(users.length > 0 && users.every((item) => item.email.endsWith(".test")), "staging_non_test_user_rejected");
  assert.equal(await prisma.lead.count(), 0, "staging_leads_must_be_empty_before_smoke");
  assert.equal(await prisma.clientCase.count(), 0, "staging_cases_must_be_empty_before_smoke");
  assert.equal(await prisma.document.count(), 0, "staging_documents_must_be_empty_before_smoke");
  assert.equal(await prisma.appointment.count(), 0, "staging_appointments_must_be_empty_before_smoke");

  return { migrations: migrations.length, seed };
}

async function runWorkflowSmoke(prisma: PrismaClient, marker: string) {
  const admin = await prisma.user.findFirst({ where: { role: Role.SUPER_ADMIN }, orderBy: { createdAt: "asc" }, select: { id: true } });
  assert.ok(admin, "staging_admin_missing");
  const clientEmail = `${marker}.client@example.test`;
  const caseEmail = `${marker}.case@example.test`;
  const concurrentEmail = `${marker}.concurrent@example.test`;

  const clientLead = await prisma.lead.create({ data: syntheticLead(`${marker}_lead_client`, clientEmail, "Staging Acceptance Client") });
  const firstClient = await convertLeadToClientRecord(prisma, clientLead.id);
  const secondClient = await convertLeadToClientRecord(prisma, clientLead.id);
  assert.equal(firstClient.idempotent, false);
  assert.equal(secondClient.idempotent, true);

  const caseLead = await prisma.lead.create({ data: syntheticLead(`${marker}_lead_case`, caseEmail, "Staging Acceptance Case") });
  const firstCase = await convertLeadToCaseRecord(prisma, {
    leadId: caseLead.id,
    title: "Staging Acceptance Case",
    assignedLawyerId: admin.id,
    caseNumber: `${marker}-case-1`,
    description: `${marker} synthetic staging workflow case.`
  });
  const secondCase = await convertLeadToCaseRecord(prisma, {
    leadId: caseLead.id,
    title: "Staging Acceptance Case",
    assignedLawyerId: admin.id,
    caseNumber: `${marker}-case-1`,
    description: `${marker} synthetic staging workflow case.`
  });
  assert.equal(firstCase.idempotent, false);
  assert.equal(secondCase.idempotent, true);

  const appointmentLead = await prisma.lead.create({ data: syntheticLead(`${marker}_lead_appointment`, `${marker}.appointment@example.test`, "Staging Acceptance Appointment") });
  const firstAppointment = await convertLeadToAppointmentRecord(prisma, {
    leadId: appointmentLead.id,
    appointmentType: AppointmentType.OFFICE,
    preferredDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    preferredTime: "09:30",
    assignedLawyerId: admin.id,
    adminNote: `${marker} synthetic appointment.`
  });
  const secondAppointment = await convertLeadToAppointmentRecord(prisma, {
    leadId: appointmentLead.id,
    appointmentType: AppointmentType.OFFICE,
    preferredDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    preferredTime: "09:30",
    assignedLawyerId: admin.id
  });
  assert.equal(firstAppointment.idempotent, false);
  assert.equal(secondAppointment.idempotent, true);

  await prisma.task.create({
    data: { id: `${marker}_task`, title: "Staging Acceptance Task", status: "open", priority: "high", caseId: firstCase.clientCase.id, entityType: "case", entityId: firstCase.clientCase.id, assignedUserId: admin.id, createdById: admin.id }
  });
  assert.equal(canTransitionTaskStatus("open", "in_progress"), true);
  await prisma.hearing.create({
    data: { id: `${marker}_hearing`, caseId: firstCase.clientCase.id, title: "Staging Acceptance Hearing", courtName: "Test Mahkemesi", hearingDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), hearingTime: "10:00", status: "scheduled" }
  });
  await prisma.notification.create({
    data: { id: `${marker}_notification`, userId: firstCase.clientId, title: "Staging Acceptance Notification", body: "Synthetic notification.", type: "info", priority: "normal", channel: "in_app", entityType: "case", entityId: firstCase.clientCase.id, actionUrl: "/panel/dosyalarim" }
  });
  await prisma.document.create({
    data: { id: `${marker}_document`, clientId: firstCase.clientId, caseId: firstCase.clientCase.id, fileName: "staging-acceptance.pdf", fileUrl: "/api/documents/staging-acceptance/download", mimeType: "application/pdf", size: 128, documentType: "smoke", notes: `${marker} synthetic metadata only.` }
  });
  await prisma.auditLog.create({
    data: { id: `${marker}_audit`, actorId: admin.id, action: "postgres.staging.workflow.smoke", entityType: "ClientCase", entityId: firstCase.clientCase.id, metadata: { scope: "staging_acceptance", marker } }
  });

  await assert.rejects(
    prisma.$transaction(async (tx) => {
      await tx.document.create({ data: { id: `${marker}_rollback_document`, clientId: firstCase.clientId, caseId: firstCase.clientCase.id, fileName: "rollback.pdf", fileUrl: "/tmp/rollback.pdf", mimeType: "application/pdf", size: 1, documentType: "rollback" } });
      throw new Error("intentional_rollback");
    }),
    /intentional_rollback/
  );
  assert.equal(await prisma.document.count({ where: { id: `${marker}_rollback_document` } }), 0);

  const concurrentLead = await prisma.lead.create({ data: syntheticLead(`${marker}_lead_concurrent`, concurrentEmail, "Staging Acceptance Concurrent") });
  const concurrent = await Promise.allSettled([
    convertLeadToClientRecord(prisma, concurrentLead.id),
    convertLeadToClientRecord(prisma, concurrentLead.id)
  ]);
  const fulfilled = concurrent.filter((item) => item.status === "fulfilled").length;
  assert.ok(fulfilled >= 1, "staging_concurrent_conversion_failed");
  const concurrentClientCount = await prisma.user.count({ where: { email: concurrentEmail } });
  assert.equal(concurrentClientCount, 1, "staging_concurrent_duplicate_client");

  await assert.rejects(
    prisma.clientCase.create({ data: { id: `${marker}_bad_fk`, clientId: `${marker}_missing_client`, title: "Bad FK", category: "Smoke", status: CaseStatus.INTAKE, description: "Synthetic FK failure." } }),
    /Foreign key constraint|violates foreign key|foreign key/i
  );
  await assert.rejects(
    prisma.user.create({ data: { id: `${marker}_duplicate_user`, email: clientEmail, name: "Duplicate", role: Role.CLIENT } }),
    /Unique constraint|duplicate key|unique|P2002/i
  );
  assert.ok((await prisma.clientCase.count({ where: { clientId: firstCase.clientId } })) >= 1, "staging_ownership_query_failed");
  assert.equal(await prisma.auditLog.count({ where: { id: `${marker}_audit` } }), 1, "staging_audit_missing");

  return {
    workflow: {
      leadConversion: true,
      duplicateConversion: true,
      appointment: true,
      taskTransition: true,
      rollback: true,
      ownership: true,
      audit: true,
      foreignKeyFailure: true,
      uniqueFailure: true
    },
    concurrency: { fulfilled, clientCount: concurrentClientCount }
  };
}

async function runPgvectorSmoke(prisma: PrismaClient, marker: string) {
  const documentId = `${marker}_vector_doc`;
  const chunkId = `${marker}_vector_chunk`;
  const embeddingId = `${marker}_vector_embedding`;
  await prisma.knowledgeDocument.create({
    data: { id: documentId, title: "Staging Vector Smoke", slug: `${marker}-vector-smoke`, content: "Synthetic staging vector content.", sourceType: "NOTE", language: "tr", version: "v1", confidenceScore: 90, aiUsable: true, assistantUsable: true, ragUsable: true, isPublished: true, embeddingStatus: "ready", indexStatus: "INDEXED", tokenCount: 4, chunkCount: 1 }
  });
  await prisma.knowledgeChunk.create({
    data: { id: chunkId, knowledgeDocumentId: documentId, title: "Staging Vector Smoke", heading: "Staging Vector Smoke", content: "Synthetic staging vector content.", contentHash: `${marker}_vector_hash`, order: 0, chunkIndex: 0, characterCount: 33, confidenceScore: 90, sourceType: "NOTE", embeddingStatus: "NOT_STARTED", isActive: true }
  });
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "KnowledgeChunkEmbedding" (
      "id", "chunkId", "provider", "model", "dimension", "contentHash",
      "chunkContentHash", "embeddingFormatVersion", "embedding", "status", "metadata", "createdAt", "updatedAt"
    ) VALUES (
      ${embeddingId}, ${chunkId}, 'mock', 'staging-acceptance-vector', 3, ${`${marker}_semantic_hash`},
      ${`${marker}_vector_hash`}, 'semantic-v1', '[1,0,0]'::vector, 'READY',
      ${JSON.stringify({ scope: "staging_acceptance", marker })}::jsonb, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
  `);
  const rows = await prisma.$queryRaw<Array<{ chunkId: string; distance: number | string }>>(Prisma.sql`
    SELECT "chunkId", ("embedding" <=> '[1,0,0]'::vector) AS distance
    FROM "KnowledgeChunkEmbedding"
    WHERE "id" = ${embeddingId}
    LIMIT 1
  `);
  assert.equal(rows[0]?.chunkId, chunkId, "staging_vector_read_failed");
  assert.equal(Number(rows[0]?.distance), 0, "staging_vector_distance_mismatch");
  const index = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS(
      SELECT 1 FROM pg_indexes
      WHERE schemaname='public' AND indexname='KnowledgeChunkEmbedding_provider_model_dimension_status_idx'
    ) AS exists
  `;
  assert.equal(index[0]?.exists, true, "staging_vector_index_missing");
  const retrievalMode = getRetrievalFeatureMode({ env: process.env, presentationMode: false });
  assert.equal(retrievalMode, "lexical", "staging_hybrid_active_rejected");
  return { insertRead: true, indexPresent: true, retrievalMode };
}

async function cleanupSyntheticRecords(prisma: PrismaClient, marker: string) {
  const emails = [
    `${marker}.client@example.test`,
    `${marker}.case@example.test`,
    `${marker}.concurrent@example.test`,
    `${marker}.appointment@example.test`
  ];
  const leads = await prisma.lead.findMany({ where: { id: { startsWith: marker } }, select: { id: true, convertedClientId: true, convertedCaseId: true, convertedAppointmentId: true } });
  const clientIds = leads.flatMap((lead) => lead.convertedClientId ? [lead.convertedClientId] : []);
  const caseIds = leads.flatMap((lead) => lead.convertedCaseId ? [lead.convertedCaseId] : []);
  const appointmentIds = leads.flatMap((lead) => lead.convertedAppointmentId ? [lead.convertedAppointmentId] : []);
  const vectorDocumentId = `${marker}_vector_doc`;

  await prisma.$transaction(async (tx) => {
    await tx.auditLog.deleteMany({ where: { id: { startsWith: marker } } });
    await tx.document.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { notes: { contains: marker } }, { caseId: { in: caseIds } }, { clientId: { in: clientIds } }] } });
    await tx.task.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { caseId: { in: caseIds } }, { appointmentId: { in: appointmentIds } }, { leadId: { in: leads.map((lead) => lead.id) } }] } });
    await tx.hearing.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { caseId: { in: caseIds } }] } });
    await tx.notification.deleteMany({ where: { OR: [{ id: { startsWith: marker } }, { userId: { in: clientIds } }] } });
    await tx.internalNote.deleteMany({ where: { OR: [{ entityId: { startsWith: marker } }, { caseId: { in: caseIds } }, { appointmentId: { in: appointmentIds } }, { leadId: { in: leads.map((lead) => lead.id) } }, { clientId: { in: clientIds } }] } });
    await tx.caseTimelineEvent.deleteMany({ where: { caseId: { in: caseIds } } });
    await tx.appointment.deleteMany({ where: { OR: [{ id: { in: appointmentIds } }, { leadId: { in: leads.map((lead) => lead.id) } }] } });
    await tx.clientCase.deleteMany({ where: { OR: [{ id: { in: caseIds } }, { leadId: { in: leads.map((lead) => lead.id) } }] } });
    await tx.consentLog.deleteMany({ where: { leadId: { in: leads.map((lead) => lead.id) } } });
    await tx.lead.deleteMany({ where: { id: { startsWith: marker } } });
    await tx.knowledgeDocument.deleteMany({ where: { id: vectorDocumentId } });
    await tx.user.deleteMany({ where: { OR: [{ id: { in: clientIds } }, { email: { in: emails } }] } });
  });

  const counts = await Promise.all([
    prisma.lead.count({ where: { id: { startsWith: marker } } }),
    prisma.user.count({ where: { email: { in: emails } } }),
    prisma.auditLog.count({ where: { id: { startsWith: marker } } }),
    prisma.document.count({ where: { id: { startsWith: marker } } }),
    prisma.knowledgeDocument.count({ where: { id: vectorDocumentId } })
  ]);
  return counts.reduce((sum, count) => sum + count, 0);
}

function syntheticLead(id: string, email: string, fullName: string): Prisma.LeadCreateInput {
  return {
    id,
    fullName,
    phone: "0500 000 20 01",
    email,
    city: "Test Sehri",
    category: "Staging Acceptance",
    summary: `${id} synthetic staging workflow record.`,
    kvkkConsent: true,
    contactConsent: true,
    legalDisclaimerConsent: true
  };
}

function parseEnvFile(source: string) {
  const result: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[key] = value;
  }
  return result;
}

function parsePostgresUrl(value: string) {
  const url = new URL(value);
  assert.ok(url.protocol === "postgresql:" || url.protocol === "postgres:", "postgres_url_required");
  return url;
}

function databaseName(url: URL) {
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

function isSupabase(url: URL) {
  return /(^|\.)supabase\.(com|co)$/.test(url.hostname.toLowerCase());
}

function hasProjectRef(url: URL, expectedRef: string) {
  const username = decodeURIComponent(url.username).toLowerCase();
  return url.hostname.toLowerCase().split(".").includes(expectedRef) || username.split(/[._-]/).includes(expectedRef) || username.endsWith(`.${expectedRef}`);
}

function hostMatches(host: string, contract: string, projectRef: string) {
  const normalizedHost = host.toLowerCase().replace(/\.$/, "");
  let normalizedContract = contract.toLowerCase().replace(/\.$/, "");
  normalizedContract = normalizedContract.replaceAll("{project_ref}", projectRef).replaceAll("<project_ref>", projectRef);
  if (normalizedContract.startsWith("*.")) normalizedContract = normalizedContract.slice(2);
  return normalizedHost === normalizedContract || normalizedHost.endsWith(`.${normalizedContract}`);
}

function hasProductionSignal(url: URL, expectedRef: string) {
  const scrubbed = [url.hostname, decodeURIComponent(url.username), databaseName(url)].join(" ").toLowerCase().replaceAll(expectedRef, "");
  return /(^|[._\-\s])(prod|production|live)([._\-\s]|$)/.test(scrubbed);
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const stableCode = message.match(/\b(staging_[a-z0-9_]+|production_signal_rejected|presentation_mode_must_be_disabled|postgres_url_required)\b/i)?.[1];
  if (stableCode) return stableCode;
  const prismaCode = typeof error === "object" && error && "code" in error && typeof error.code === "string" ? error.code : null;
  if (prismaCode) return `prisma_${prismaCode}`;
  return error instanceof Error ? error.constructor.name : "unknown_error";
}

main().catch((error) => {
  console.error(`Staging PostgreSQL acceptance failed: ${safeError(error)}`);
  process.exit(1);
});
