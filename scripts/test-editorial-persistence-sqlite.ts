import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient, Role, IndexMode, KnowledgeSourceType } from "@prisma/client";
import { EditorialPersistenceError } from "../lib/editorial/persistence-errors";
import type { PublicationGateInput } from "../lib/editorial/publication-gate";

const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-persistence-sqlite-"));
const databasePath = path.join(tempRoot, "editorial-persistence.db");
const databaseUrl = `file:${databasePath.replaceAll("\\", "/")}`;
let checks = 0;

async function main() {
  process.env.DATABASE_URL = databaseUrl;
  process.env.DIRECT_URL = databaseUrl;
  applySqliteMigrations(databasePath);

  const database = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    const { createEditorialPersistenceService } = await import("../lib/editorial/persistence-service");
    const service = createEditorialPersistenceService(database);
    const fixture = await seedFixture(database);
    await runAcceptance(database, service, fixture);
    console.log(`Editorial persistence SQLite: PASS (${checks} checks).`);
  } finally {
    await database.$disconnect();
    rmSync(tempRoot, { recursive: true, force: true });
    assert.equal(existsSync(tempRoot), false, "Temporary SQLite persistence database must be removed.");
  }
}

async function runAcceptance(
  database: PrismaClient,
  service: ReturnType<typeof import("../lib/editorial/persistence-service").createEditorialPersistenceService>,
  fixture: Awaited<ReturnType<typeof seedFixture>>
) {
  const initial = await service.createEditorialItemWithInitialRevision({
    contentFamily: "ARTICLE",
    target: { contentFamily: "ARTICLE", articleId: fixture.articleId },
    expectedTargetFamily: "ARTICLE",
    initialStatus: "IDEA",
    sourceType: "HUMAN",
    title: "Disposable Article",
    summary: "Disposable summary",
    content: "Disposable legal editorial content with enough body for persistence acceptance.",
    structuredMetadata: { slug: "disposable-article" },
    contentHash: "hash-article-v1",
    contentScore: 82,
    uniquenessScore: 73,
    changeSummary: "Initial import",
    actorUserId: fixture.editorId,
    publicVisibilityAllowed: true
  });
  check(initial.currentRevisionNumber === 1 && initial.version === 1, "Initial item and revision are atomic.");
  check(await database.editorialTargetLink.count({ where: { articleId: fixture.articleId } }) === 1, "Target link is created.");
  check(await database.auditLog.count({ where: { action: "editorial.item_created", entityId: initial.editorialItemId } }) === 1, "Create audit is written.");

  await rejectsCode(
    service.createEditorialItemWithInitialRevision({
      contentFamily: "ARTICLE",
      target: { contentFamily: "ARTICLE", articleId: "missing-article" },
      expectedTargetFamily: "ARTICLE",
      initialStatus: "IDEA",
      sourceType: "HUMAN",
      title: "Missing",
      content: "Missing",
      contentHash: "missing",
      actorUserId: fixture.editorId,
      publicVisibilityAllowed: true
    }),
    "TARGET_NOT_FOUND",
    "Missing target rejects without partial rows."
  );
  await rejectsCode(
    service.createEditorialItemWithInitialRevision({
      contentFamily: "ARTICLE",
      target: { contentFamily: "ARTICLE", articleId: fixture.articleId },
      expectedTargetFamily: "ARTICLE",
      initialStatus: "IDEA",
      sourceType: "HUMAN",
      title: "Duplicate",
      content: "Duplicate",
      contentHash: "duplicate",
      actorUserId: fixture.editorId,
      publicVisibilityAllowed: true
    }),
    "TARGET_ALREADY_LINKED",
    "Duplicate target rejects."
  );
  await rejectsCode(
    service.createEditorialItemWithInitialRevision({
      contentFamily: "SERVICE_AREA",
      target: { contentFamily: "SERVICE_AREA", serviceAreaId: fixture.serviceAreaId },
      expectedTargetFamily: "ARTICLE",
      initialStatus: "IDEA",
      sourceType: "HUMAN",
      title: "Mismatch",
      content: "Mismatch",
      contentHash: "mismatch",
      actorUserId: fixture.editorId,
      publicVisibilityAllowed: true
    }),
    "TARGET_FAMILY_MISMATCH",
    "Family mismatch rejects."
  );
  await rejectsCode(
    service.createEditorialItemWithInitialRevision({
      contentFamily: "INTERNAL_NOTE",
      target: { contentFamily: "INTERNAL_NOTE", knowledgeDocumentId: fixture.noteDocumentId },
      expectedTargetFamily: "INTERNAL_NOTE",
      initialStatus: "IDEA",
      sourceType: "HUMAN",
      title: "Internal",
      content: "Internal",
      contentHash: "internal",
      actorUserId: fixture.editorId,
      publicVisibilityAllowed: true
    }),
    "TARGET_FAMILY_MISMATCH",
    "Internal notes cannot be public."
  );

  const reviewed = await service.submitEditorialItemForReview({
    editorialItemId: initial.editorialItemId,
    actorUserId: fixture.editorId,
    expectedItemVersion: initial.version
  });
  check(reviewed.status === "IN_REVIEW" && reviewed.version === 2, "Review request updates status and version.");

  await rejectsCode(
    service.approveEditorialRevision({
      editorialItemId: initial.editorialItemId,
      revisionId: reviewed.revisionId ?? "",
      approvedByUserId: fixture.editorId,
      expectedItemVersion: reviewed.version
    }),
    "ACTOR_ROLE_NOT_ALLOWED",
    "Editor cannot approve legal content."
  );

  const approved = await service.approveEditorialRevision({
    editorialItemId: initial.editorialItemId,
    revisionId: reviewed.revisionId ?? "",
    approvedByUserId: fixture.lawyerId,
    expectedItemVersion: reviewed.version
  });
  check(approved.status === "APPROVED" && approved.version === 3, "Lawyer approval persists.");
  const approvalCount = await database.editorialApproval.count({ where: { editorialItemId: initial.editorialItemId, decision: "APPROVED" } });
  const retryApproval = await service.approveEditorialRevision({
    editorialItemId: initial.editorialItemId,
    revisionId: reviewed.revisionId ?? "",
    approvedByUserId: fixture.lawyerId,
    expectedItemVersion: reviewed.version
  });
  check(retryApproval.status === "APPROVED" && await database.editorialApproval.count({ where: { editorialItemId: initial.editorialItemId, decision: "APPROVED" } }) === approvalCount, "Approval retry is deterministic.");

  await rejectsCode(
    service.publishEditorialRevision({
      editorialItemId: initial.editorialItemId,
      revisionId: reviewed.revisionId ?? "",
      actorUserId: fixture.lawyerId,
      expectedItemVersion: approved.version,
      publicationGateInput: gate("ARTICLE")
    }),
    "ACTOR_ROLE_NOT_ALLOWED",
    "Lawyer cannot directly publish."
  );

  const published = await service.publishEditorialRevision({
    editorialItemId: initial.editorialItemId,
    revisionId: reviewed.revisionId ?? "",
    actorUserId: fixture.adminId,
    expectedItemVersion: approved.version,
    publicationGateInput: gate("ARTICLE")
  });
  check(published.status === "PUBLISHED" && published.sitemapEligible, "Admin publish passes gate.");
  const publicationCount = await database.editorialPublication.count({ where: { editorialItemId: initial.editorialItemId, action: "PUBLISHED" } });
  await service.publishEditorialRevision({
    editorialItemId: initial.editorialItemId,
    revisionId: reviewed.revisionId ?? "",
    actorUserId: fixture.adminId,
    expectedItemVersion: approved.version,
    publicationGateInput: gate("ARTICLE")
  });
  check(await database.editorialPublication.count({ where: { editorialItemId: initial.editorialItemId, action: "PUBLISHED" } }) === publicationCount, "Publish retry does not duplicate.");

  const appended = await service.appendEditorialRevision({
    editorialItemId: initial.editorialItemId,
    expectedItemVersion: published.version,
    expectedCurrentRevisionNumber: 1,
    actorUserId: fixture.editorId,
    sourceType: "HUMAN",
    title: "Disposable Article v2",
    content: "Second immutable revision body.",
    contentHash: "hash-article-v2",
    contentScore: 84,
    uniquenessScore: 75,
    changeSummary: "Second revision"
  });
  check(appended.currentRevisionNumber === 2 && appended.status === "IN_REVIEW", "Append creates a new current revision.");
  check(await database.editorialApproval.count({ where: { editorialItemId: initial.editorialItemId } }) === approvalCount, "Old approval history remains.");
  await rejectsCode(
    service.publishEditorialRevision({
      editorialItemId: initial.editorialItemId,
      revisionId: reviewed.revisionId ?? "",
      actorUserId: fixture.adminId,
      expectedItemVersion: appended.version,
      publicationGateInput: gate("ARTICLE", { currentRevisionMatchesApprovedRevision: false })
    }),
    "APPROVAL_REVISION_OUTDATED",
    "Old revision cannot be published."
  );

  const reviewedSecond = await service.submitEditorialItemForReview({ editorialItemId: initial.editorialItemId, actorUserId: fixture.editorId, expectedItemVersion: appended.version });
  const changeRequested = await service.requestEditorialChanges({
    editorialItemId: initial.editorialItemId,
    revisionId: reviewedSecond.revisionId ?? "",
    actorUserId: fixture.lawyerId,
    reason: "Kaynak notu netleştirilmeli.",
    expectedItemVersion: reviewedSecond.version
  });
  check(changeRequested.status === "CHANGES_REQUESTED", "Changes requested is persisted.");

  const serviceInitial = await service.createEditorialItemWithInitialRevision({
    contentFamily: "SERVICE_AREA",
    target: { contentFamily: "SERVICE_AREA", serviceAreaId: fixture.serviceAreaId },
    expectedTargetFamily: "SERVICE_AREA",
    initialStatus: "IN_REVIEW",
    sourceType: "HUMAN",
    title: "Disposable Service",
    content: "Disposable service content.",
    contentHash: "hash-service-v1",
    contentScore: 80,
    uniquenessScore: 70,
    actorUserId: fixture.editorId,
    publicVisibilityAllowed: true
  });
  const serviceApproved = await service.approveEditorialRevision({
    editorialItemId: serviceInitial.editorialItemId,
    revisionId: serviceInitial.revisionId ?? "",
    approvedByUserId: fixture.lawyerId,
    expectedItemVersion: serviceInitial.version
  });
  const scheduled = await service.scheduleEditorialPublication({
    editorialItemId: serviceInitial.editorialItemId,
    revisionId: serviceInitial.revisionId ?? "",
    actorUserId: fixture.adminId,
    expectedItemVersion: serviceApproved.version,
    scheduledAt: new Date(Date.now() + 60_000),
    publicationGateInput: gate("SERVICE_AREA")
  });
  check(scheduled.status === "SCHEDULED" && scheduled.scheduledAt !== null, "Schedule persists future publication.");
  const due = await service.findDueScheduledPublications(new Date(Date.now() + 120_000), 10);
  check(due.some((item) => item.editorialItemId === serviceInitial.editorialItemId), "Due scheduled query returns bounded candidates.");

  const archive = await service.archiveEditorialItem({
    editorialItemId: initial.editorialItemId,
    actorUserId: fixture.adminId,
    expectedItemVersion: changeRequested.version,
    reason: "Disposable archive"
  });
  check(archive.status === "ARCHIVED", "Archive preserves history.");
}

async function seedFixture(database: PrismaClient) {
  await database.user.createMany({
    data: [
      { id: "editorial_sqlite_admin", email: "editorial-sqlite-admin@example.test", role: Role.SUPER_ADMIN, name: "Editorial Admin" },
      { id: "editorial_sqlite_editor", email: "editorial-sqlite-editor@example.test", role: Role.EDITOR, name: "Editorial Editor" },
      { id: "editorial_sqlite_lawyer", email: "editorial-sqlite-lawyer@example.test", role: Role.LAWYER, name: "Editorial Lawyer" },
      { id: "editorial_sqlite_client", email: "editorial-sqlite-client@example.test", role: Role.CLIENT, name: "Editorial Client" }
    ]
  });
  const city = await database.city.create({ data: { name: "Rize", slug: "rize", isActive: true } });
  const serviceArea = await database.serviceArea.create({
    data: {
      title: "Disposable Service",
      slug: "disposable-service",
      shortDescription: "Disposable",
      longDescription: "Disposable",
      seoTitle: "Disposable Service",
      seoDescription: "Disposable service description.",
      faq: [],
      requiredDocuments: [],
      processSteps: [],
      relatedServices: []
    }
  });
  await database.cityServiceLanding.create({ data: { cityId: city.id, serviceAreaId: serviceArea.id, slug: "disposable-service", indexMode: IndexMode.INDEX, contentScore: 80, uniquenessScore: 70 } });
  const article = await database.article.create({ data: { title: "Disposable Article", slug: "disposable-article", excerpt: "Disposable", content: "Disposable", category: "Test" } });
  await database.fAQ.create({ data: { id: "editorial_sqlite_faq", question: "Disposable question?", answer: "Disposable answer.", category: "Test" } });
  await database.glossaryTerm.create({ data: { id: "editorial_sqlite_glossary", term: "Disposable term", slug: "disposable-term", definition: "Disposable definition." } });
  const note = await database.knowledgeDocument.create({ data: { title: "Internal note", slug: "internal-note", content: "Internal note", sourceType: KnowledgeSourceType.NOTE } });
  return { adminId: "editorial_sqlite_admin", editorId: "editorial_sqlite_editor", lawyerId: "editorial_sqlite_lawyer", clientId: "editorial_sqlite_client", articleId: article.id, serviceAreaId: serviceArea.id, noteDocumentId: note.id };
}

function gate(contentFamily: PublicationGateInput["contentFamily"], overrides: Partial<PublicationGateInput> = {}): PublicationGateInput {
  return {
    workflowStatus: "APPROVED",
    legalApprovalPresent: true,
    approvedByUserIdPresent: true,
    approvedAtPresent: true,
    currentRevisionMatchesApprovedRevision: true,
    contentScore: 80,
    uniquenessScore: 70,
    sourceRequirementsSatisfied: true,
    legalRiskFlagsResolved: true,
    riskFlags: [],
    technicalSeoPassed: true,
    canonicalValid: true,
    schemaValid: true,
    slugValid: true,
    internalLinksValid: true,
    noindexRequested: false,
    scheduledAt: null,
    currentTime: new Date(),
    contentFamily,
    publicVisibilityAllowed: true,
    ...overrides
  };
}

async function rejectsCode(promise: Promise<unknown>, code: EditorialPersistenceError["code"], message: string) {
  await assert.rejects(
    promise,
    (error: unknown) => error instanceof EditorialPersistenceError && error.code === code,
    message
  );
  checks += 1;
}

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  checks += 1;
}

function applySqliteMigrations(targetPath: string) {
  const database = new DatabaseSync(targetPath);
  try {
    database.exec("PRAGMA foreign_keys = OFF;");
    database.exec(`
      CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "checksum" TEXT NOT NULL,
        "finished_at" DATETIME,
        "migration_name" TEXT NOT NULL,
        "logs" TEXT,
        "rolled_back_at" DATETIME,
        "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "applied_steps_count" INTEGER NOT NULL DEFAULT 0
      );
    `);
    const migrationsRoot = path.join(process.cwd(), "prisma", "migrations");
    const migrations = readdirSync(migrationsRoot)
      .filter((name) => statSync(path.join(migrationsRoot, name)).isDirectory())
      .sort();
    for (const name of migrations) {
      const sql = readFileSync(path.join(migrationsRoot, name, "migration.sql"), "utf8");
      database.exec("BEGIN;");
      try {
        database.exec(sql);
        database.prepare(`
          INSERT INTO "_prisma_migrations"
            ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
          VALUES (?, ?, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP, 1)
        `).run(randomUUID(), hashText(sql), name);
        database.exec("COMMIT;");
      } catch (error) {
        database.exec("ROLLBACK;");
        throw error;
      }
    }
    database.exec("PRAGMA foreign_keys = ON;");
  } finally {
    database.close();
  }
}

function hashText(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

main().catch((error: unknown) => {
  if (error instanceof Error) {
    console.error(error.message);
    if (error.cause instanceof Error) console.error(error.cause.message);
  } else {
    console.error("Unknown editorial SQLite persistence error.");
  }
  process.exitCode = 1;
});
