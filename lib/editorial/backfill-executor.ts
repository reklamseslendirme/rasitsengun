import { createHash } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  calculateManifestChecksum,
  createEditorialBackfillManifest,
  createSourceIdentityFingerprint,
  createSourceStateFingerprint,
  isBlockedPlanAction,
  type EditorialBackfillManifest,
  type EditorialBackfillSourceModel,
  type EditorialBackfillSourceRow
} from "@/lib/editorial/backfill-manifest";
import {
  backfillExecutorError,
  isEditorialBackfillExecutorError
} from "@/lib/editorial/backfill-executor-errors";
import type {
  EditorialBackfillBatchResult,
  EditorialBackfillEditorialCounts,
  EditorialBackfillExecutorInput,
  EditorialBackfillExecutorResult,
  EditorialBackfillLegacySnapshot,
  EditorialBackfillResolvedEntry,
  EditorialBackfillResolvedSource,
  EditorialBackfillSourceInventory
} from "@/lib/editorial/backfill-executor-types";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";
import {
  toPrismaEditorialContentFamily,
  toPrismaEditorialRevisionSource,
  toPrismaEditorialWorkflowStatus
} from "@/lib/editorial/persistence-mapping";
import type { EditorialTargetIdentity } from "@/lib/editorial/persistence-types";

type Client = PrismaClient;
type Transaction = Prisma.TransactionClient;
type TargetLinkSelect = {
  id: string;
  editorialItemId: string;
  contentFamily: unknown;
};
type ExistingBackfillState = {
  itemId: string;
  revisionId: string;
};

const BACKFILL_AUDIT_ACTION = "editorial.legacy_backfilled_for_review";
const CHANGE_SUMMARY = "legacy editorial import";
const WRITE_APPROVAL_FLAGS = [
  "EDITORIAL_STAGING_BACKFILL_APPROVED",
  "EDITORIAL_STAGING_LEGACY_LINK_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_LEGACY_CONTENT_UPDATE_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_STAGING_SECURITY_HARDENING_APPROVED",
  "EDITORIAL_PRODUCTION_BACKFILL_APPROVED",
  "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"
] as const;
const STAGING_FORBIDDEN_APPROVAL_FLAGS = [
  "EDITORIAL_STAGING_LEGACY_LINK_APPROVED",
  "EDITORIAL_STAGING_APPROVAL_CREATION_APPROVED",
  "EDITORIAL_STAGING_PUBLICATION_APPROVED",
  "EDITORIAL_STAGING_LEGACY_CONTENT_UPDATE_APPROVED",
  "EDITORIAL_STAGING_AI_GENERATION_APPROVED",
  "EDITORIAL_STAGING_MIGRATION_APPROVED",
  "EDITORIAL_STAGING_SECURITY_HARDENING_APPROVED",
  "EDITORIAL_PRODUCTION_BACKFILL_APPROVED",
  "EDITORIAL_PRODUCTION_MIGRATION_APPROVED"
] as const;

export async function executeEditorialBackfill(client: Client, input: EditorialBackfillExecutorInput): Promise<EditorialBackfillExecutorResult> {
  assertExecutorEnvironment(input.target ?? "DISPOSABLE");
  assertManifestContract(input.manifest, input.expectedManifestChecksum, input.expectedSourceSnapshotFingerprint);
  const legacyBefore = await readLegacySnapshot(client);
  const inventory = await readEditorialBackfillSourceInventory(client, input.manifest);
  if (inventory.sourceSnapshotFingerprint !== input.expectedSourceSnapshotFingerprint) {
    throw backfillExecutorError("SOURCE_SNAPSHOT_MISMATCH", "Source snapshot fingerprint does not match the manifest.");
  }
  const resolved = resolveManifestEntries(input.manifest, inventory);
  const batchNumbers = input.batchNumbers?.length ? [...new Set(input.batchNumbers)].sort((left, right) => left - right) : batchNumbersFromManifest(input.manifest);
  const batches: EditorialBackfillBatchResult[] = [];
  let createdCount = 0;
  let alreadyAppliedCount = 0;
  let blockedCount = 0;

  for (const batchNumber of batchNumbers) {
    const batchEntries = resolved.filter((entry) => entry.entry.batchNumber === batchNumber);
    if (batchEntries.length === 0) continue;
    const result = await applyBatch(client, input, batchNumber, batchEntries);
    batches.push(result);
    createdCount += result.createdCount;
    alreadyAppliedCount += result.alreadyAppliedCount;
    blockedCount += result.blockedCount;
  }

  const legacyAfter = await readLegacySnapshot(client);
  assertLegacyStable(legacyBefore, legacyAfter, createdCount);
  return {
    manifestChecksum: input.expectedManifestChecksum,
    sourceSnapshotFingerprint: input.expectedSourceSnapshotFingerprint,
    batchSize: input.manifest.batchSize,
    batchCount: input.manifest.batchCount,
    totalEntries: resolved.length,
    createdCount,
    alreadyAppliedCount,
    blockedCount,
    batches,
    finalCounts: await readEditorialCounts(client),
    legacyBefore,
    legacyAfter
  };
}

export async function readEditorialBackfillSourceInventory(client: Client, manifest: EditorialBackfillManifest): Promise<EditorialBackfillSourceInventory> {
  const rows = [
    ...await readCityServiceLandings(client),
    ...await readServiceAreas(client),
    ...await readArticles(client),
    ...await readFaqs(client),
    ...await readGlossaryTerms(client),
    ...await readKnowledgeDocuments(client)
  ];
  const regenerated = createEditorialBackfillManifest({
    generatedAt: new Date("2026-01-01T00:00:00.000Z"),
    environment: "staging",
    projectFingerprint: manifest.projectFingerprint,
    postgresMajor: manifest.postgresMajor,
    appliedMigrationCount: manifest.appliedMigrationCount,
    editorialTablesExpectedEmpty: true,
    rows
  });
  return {
    rows,
    sourceSnapshotFingerprint: regenerated.sourceSnapshotFingerprint,
    publicCandidates: regenerated.totalPublicCandidates,
    legacyFingerprint: fingerprintRows(rows, "legacy"),
    publicServingFingerprint: fingerprintRows(rows.filter((row) => row.publicCandidate), "public")
  };
}

export async function readLegacySnapshot(client: Client): Promise<EditorialBackfillLegacySnapshot> {
  const [
    cityServiceLanding,
    serviceArea,
    article,
    faq,
    glossaryTerm,
    knowledgeDocument,
    contentDraft,
    user,
    auditLogCount
  ] = await Promise.all([
    client.cityServiceLanding.count(),
    client.serviceArea.count(),
    client.article.count(),
    client.fAQ.count(),
    client.glossaryTerm.count(),
    client.knowledgeDocument.count(),
    client.contentDraft.count(),
    client.user.count(),
    client.auditLog.count()
  ]);
  const inventory = await readEditorialBackfillSourceInventory(client, emptyManifestContract());
  return {
    rowCounts: { CityServiceLanding: cityServiceLanding, ServiceArea: serviceArea, Article: article, FAQ: faq, GlossaryTerm: glossaryTerm, KnowledgeDocument: knowledgeDocument, ContentDraft: contentDraft, User: user },
    legacyFingerprint: inventory.legacyFingerprint,
    publicServingFingerprint: inventory.publicServingFingerprint,
    auditLogCount
  };
}

export async function readEditorialCounts(client: Client): Promise<EditorialBackfillEditorialCounts> {
  const [
    editorialItems,
    editorialRevisions,
    editorialTargetLinks,
    editorialApprovals,
    editorialPublications,
    backfillAuditEvents,
    statusRows,
    sourceRows,
    familyRows
  ] = await Promise.all([
    client.editorialItem.count(),
    client.editorialRevision.count(),
    client.editorialTargetLink.count(),
    client.editorialApproval.count(),
    client.editorialPublication.count(),
    client.auditLog.count({ where: { action: BACKFILL_AUDIT_ACTION } }),
    client.editorialItem.groupBy({ by: ["workflowStatus"], _count: { _all: true } }),
    client.editorialRevision.groupBy({ by: ["sourceType"], _count: { _all: true } }),
    client.editorialItem.groupBy({ by: ["contentFamily"], _count: { _all: true } })
  ]);
  return {
    editorialItems,
    editorialRevisions,
    editorialTargetLinks,
    editorialApprovals,
    editorialPublications,
    backfillAuditEvents,
    statusDistribution: Object.fromEntries(statusRows.map((row) => [String(row.workflowStatus), row._count._all])),
    revisionSourceDistribution: Object.fromEntries(sourceRows.map((row) => [String(row.sourceType), row._count._all])),
    familyDistribution: Object.fromEntries(familyRows.map((row) => [String(row.contentFamily), row._count._all]))
  };
}

function assertManifestContract(manifest: EditorialBackfillManifest, expectedManifestChecksum: string, expectedSourceSnapshotFingerprint: string) {
  if (calculateManifestChecksum(manifest) !== expectedManifestChecksum || manifest.manifestChecksum !== expectedManifestChecksum) {
    throw backfillExecutorError("MANIFEST_CHECKSUM_MISMATCH", "Manifest checksum does not match.");
  }
  if (manifest.sourceSnapshotFingerprint !== expectedSourceSnapshotFingerprint) {
    throw backfillExecutorError("SOURCE_SNAPSHOT_MISMATCH", "Manifest source snapshot fingerprint does not match.");
  }
  if (manifest.entries.some((entry) => entry.proposedInitialWorkflowStatus !== "IN_REVIEW")) {
    throw backfillExecutorError("INVALID_MANIFEST", "Backfill executor accepts only IN_REVIEW initial entries.");
  }
  if (manifest.entries.some((entry) => entry.proposedRevisionSourceType !== "IMPORT")) {
    throw backfillExecutorError("INVALID_MANIFEST", "Backfill executor accepts only IMPORT revisions.");
  }
  if (manifest.entries.some((entry) => isBlockedPlanAction(entry.planAction))) {
    throw backfillExecutorError("INVALID_MANIFEST", "Blocked manifest entries cannot be executed.");
  }
}

function resolveManifestEntries(manifest: EditorialBackfillManifest, inventory: EditorialBackfillSourceInventory): EditorialBackfillResolvedEntry[] {
  const byIdentity = new Map<string, EditorialBackfillResolvedSource[]>();
  for (const row of inventory.rows) {
    const identity = createSourceIdentityFingerprint(row.sourceModel, row.rawPrimaryKey);
    byIdentity.set(identity, [...(byIdentity.get(identity) ?? []), row]);
  }
  return manifest.entries
    .filter((entry) => entry.planAction === "CREATE_ITEM_AND_REVISION")
    .map((entry) => {
      const matches = byIdentity.get(entry.sourceIdentityFingerprint) ?? [];
      if (matches.length === 0) throw backfillExecutorError("ENTRY_NOT_RESOLVED", "Manifest entry could not be resolved.");
      if (matches.length > 1) throw backfillExecutorError("ENTRY_RESOLUTION_AMBIGUOUS", "Manifest entry matched more than one source.");
      const source = matches[0];
      if (!source) throw backfillExecutorError("ENTRY_NOT_RESOLVED", "Manifest entry could not be resolved.");
      const state = stateFingerprintForSource(source);
      if (state !== entry.sourceStateFingerprint) throw backfillExecutorError("ENTRY_STATE_STALE", "Manifest entry source state is stale.", { retryable: true });
      if (source.proposedContentFamily !== entry.proposedContentFamily || source.targetKind !== entry.targetKind) {
        throw backfillExecutorError("TARGET_FAMILY_MISMATCH", "Source family or target kind changed.");
      }
      return { entry, source };
    });
}

async function applyBatch(client: Client, input: EditorialBackfillExecutorInput, batchNumber: number, entries: readonly EditorialBackfillResolvedEntry[]): Promise<EditorialBackfillBatchResult> {
  let createdCount = 0;
  let alreadyAppliedCount = 0;
  const blockedCount = 0;
  try {
    await client.$transaction(async (tx) => {
      let createdInBatch = 0;
      for (const resolved of entries) {
        const existing = await readExistingBackfillState(tx, resolved.source.target);
        if (existing) {
          await assertAlreadyApplied(tx, resolved, existing);
          alreadyAppliedCount += 1;
          continue;
        }
        if (input.mode === "PLAN") continue;
        await assertTargetStillAvailable(tx, resolved.source.target);
        const created = await createBackfillRecords(tx, input.manifest, resolved, batchNumber, input.failAuditForBatch === batchNumber);
        createdCount += 1;
        createdInBatch += 1;
        if (input.failAfterCreatesInBatch && createdInBatch === input.failAfterCreatesInBatch) {
          throw backfillExecutorError("BATCH_TRANSACTION_FAILED", "Injected batch rollback after create.", { details: { batchNumber } });
        }
        await assertNoApprovalOrPublication(tx, created.itemId);
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 60_000 });
  } catch (error) {
    if (isEditorialBackfillExecutorError(error)) throw error;
    throw backfillExecutorError("BATCH_TRANSACTION_FAILED", "Backfill batch transaction failed.", { cause: error, retryable: true, details: safeErrorDetails(error) });
  }
  const counts = await readEditorialCounts(client);
  return {
    batchNumber,
    entryCount: entries.length,
    createdCount,
    alreadyAppliedCount,
    blockedCount,
    transactionCommitted: true,
    cumulativeItemCount: counts.editorialItems,
    cumulativeRevisionCount: counts.editorialRevisions,
    cumulativeTargetLinkCount: counts.editorialTargetLinks
  };
}

async function createBackfillRecords(tx: Transaction, manifest: EditorialBackfillManifest, resolved: EditorialBackfillResolvedEntry, batchNumber: number, failAudit: boolean): Promise<ExistingBackfillState> {
  const item = await tx.editorialItem.create({
    data: {
      contentFamily: toPrismaEditorialContentFamily(resolved.entry.proposedContentFamily),
      workflowStatus: toPrismaEditorialWorkflowStatus("IN_REVIEW"),
      currentRevisionNumber: 1,
      version: 1,
      publicVisibilityAllowed: resolved.entry.publicVisibilityAllowed,
      createdByUserId: null,
      updatedByUserId: null
    }
  });
  const revision = await tx.editorialRevision.create({
    data: {
      editorialItemId: item.id,
      revisionNumber: 1,
      sourceType: toPrismaEditorialRevisionSource("IMPORT"),
      title: resolved.source.snapshot.title,
      summary: resolved.source.snapshot.summary,
      content: resolved.source.snapshot.content,
      structuredMetadata: resolved.source.snapshot.structuredMetadata,
      contentHash: resolved.source.snapshot.contentHash,
      contentScore: resolved.entry.contentScore,
      uniquenessScore: resolved.entry.uniquenessScore,
      changeSummary: CHANGE_SUMMARY,
      createdByUserId: null
    }
  });
  await tx.editorialTargetLink.create({ data: targetLinkCreateInput(item.id, resolved.source.target) });
  if (failAudit) throw backfillExecutorError("AUDIT_WRITE_FAILED", "Injected audit failure.");
  await tx.auditLog.create({
    data: {
      actorId: null,
      action: BACKFILL_AUDIT_ACTION,
      entityType: "EditorialItem",
      entityId: item.id,
      metadata: {
        editorialItemId: item.id,
        contentFamily: resolved.entry.proposedContentFamily,
        revisionNumber: 1,
        initialStatus: "IN_REVIEW",
        sourceType: "IMPORT",
        manifestChecksum: manifest.manifestChecksum,
        batchNumber,
        sourceIdentityFingerprint: resolved.entry.sourceIdentityFingerprint
      }
    }
  });
  return { itemId: item.id, revisionId: revision.id };
}

async function assertAlreadyApplied(tx: Transaction, resolved: EditorialBackfillResolvedEntry, existing: ExistingBackfillState) {
  const [item, revision, approvals, publications] = await Promise.all([
    tx.editorialItem.findUnique({ where: { id: existing.itemId }, select: { id: true, contentFamily: true, workflowStatus: true, currentRevisionNumber: true, publicVisibilityAllowed: true } }),
    tx.editorialRevision.findUnique({ where: { editorialItemId_revisionNumber: { editorialItemId: existing.itemId, revisionNumber: 1 } }, select: { id: true, sourceType: true, contentHash: true, revisionNumber: true } }),
    tx.editorialApproval.count({ where: { editorialItemId: existing.itemId } }),
    tx.editorialPublication.count({ where: { editorialItemId: existing.itemId } })
  ]);
  if (!item || !revision) throw backfillExecutorError("EXISTING_BACKFILL_CONFLICT", "Existing backfill item is incomplete.");
  const ok = String(item.contentFamily) === resolved.entry.proposedContentFamily
    && String(item.workflowStatus) === "IN_REVIEW"
    && item.currentRevisionNumber === 1
    && item.publicVisibilityAllowed === resolved.entry.publicVisibilityAllowed
    && String(revision.sourceType) === "IMPORT"
    && revision.revisionNumber === 1
    && revision.contentHash === resolved.source.snapshot.contentHash
    && approvals === 0
    && publications === 0;
  if (!ok) throw backfillExecutorError("EXISTING_BACKFILL_CONFLICT", "Existing backfill state does not match the manifest.");
}

async function assertTargetStillAvailable(tx: Transaction, target: EditorialTargetIdentity) {
  if (!await targetExists(tx, target)) throw backfillExecutorError("TARGET_MISSING", "Backfill target is missing.");
  if (await readExistingBackfillState(tx, target)) throw backfillExecutorError("TARGET_ALREADY_LINKED_CONFLICT", "Backfill target is already linked.");
}

async function assertNoApprovalOrPublication(tx: Transaction, editorialItemId: string) {
  const [approvals, publications] = await Promise.all([
    tx.editorialApproval.count({ where: { editorialItemId } }),
    tx.editorialPublication.count({ where: { editorialItemId } })
  ]);
  if (approvals !== 0 || publications !== 0) throw backfillExecutorError("EXISTING_BACKFILL_CONFLICT", "Backfill must not create approvals or publications.");
}

async function readExistingBackfillState(tx: Transaction, target: EditorialTargetIdentity): Promise<ExistingBackfillState | null> {
  const link = await findTargetLink(tx, target);
  if (!link) return null;
  if (String(link.contentFamily) !== target.contentFamily) {
    throw backfillExecutorError("TARGET_FAMILY_MISMATCH", "Existing target link family does not match.");
  }
  const revision = await tx.editorialRevision.findUnique({ where: { editorialItemId_revisionNumber: { editorialItemId: link.editorialItemId, revisionNumber: 1 } }, select: { id: true } });
  return { itemId: link.editorialItemId, revisionId: revision?.id ?? "" };
}

async function findTargetLink(tx: Transaction, target: EditorialTargetIdentity): Promise<TargetLinkSelect | null> {
  const select = { id: true, editorialItemId: true, contentFamily: true };
  switch (target.contentFamily) {
    case "PROGRAMMATIC_LANDING":
      return tx.editorialTargetLink.findUnique({ where: { cityServiceLandingId: target.cityServiceLandingId }, select });
    case "SERVICE_AREA":
      return tx.editorialTargetLink.findUnique({ where: { serviceAreaId: target.serviceAreaId }, select });
    case "ARTICLE":
      return tx.editorialTargetLink.findUnique({ where: { articleId: target.articleId }, select });
    case "FAQ":
      return tx.editorialTargetLink.findUnique({ where: { faqId: target.faqId }, select });
    case "GLOSSARY_TERM":
      return tx.editorialTargetLink.findUnique({ where: { glossaryTermId: target.glossaryTermId }, select });
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return tx.editorialTargetLink.findUnique({ where: { knowledgeDocumentId: target.knowledgeDocumentId }, select });
  }
}

async function targetExists(tx: Transaction, target: EditorialTargetIdentity) {
  switch (target.contentFamily) {
    case "PROGRAMMATIC_LANDING":
      return Boolean(await tx.cityServiceLanding.findUnique({ where: { id: target.cityServiceLandingId }, select: { id: true } }));
    case "SERVICE_AREA":
      return Boolean(await tx.serviceArea.findUnique({ where: { id: target.serviceAreaId }, select: { id: true } }));
    case "ARTICLE":
      return Boolean(await tx.article.findUnique({ where: { id: target.articleId }, select: { id: true } }));
    case "FAQ":
      return Boolean(await tx.fAQ.findUnique({ where: { id: target.faqId }, select: { id: true } }));
    case "GLOSSARY_TERM":
      return Boolean(await tx.glossaryTerm.findUnique({ where: { id: target.glossaryTermId }, select: { id: true } }));
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return Boolean(await tx.knowledgeDocument.findUnique({ where: { id: target.knowledgeDocumentId }, select: { id: true } }));
  }
}

function targetLinkCreateInput(editorialItemId: string, target: EditorialTargetIdentity): Prisma.EditorialTargetLinkUncheckedCreateInput {
  const base = { editorialItemId, contentFamily: toPrismaEditorialContentFamily(target.contentFamily) };
  switch (target.contentFamily) {
    case "PROGRAMMATIC_LANDING":
      return { ...base, cityServiceLandingId: target.cityServiceLandingId };
    case "SERVICE_AREA":
      return { ...base, serviceAreaId: target.serviceAreaId };
    case "ARTICLE":
      return { ...base, articleId: target.articleId };
    case "FAQ":
      return { ...base, faqId: target.faqId };
    case "GLOSSARY_TERM":
      return { ...base, glossaryTermId: target.glossaryTermId };
    case "PETITION_TEMPLATE":
    case "DOCUMENT_TEMPLATE":
    case "COURT_DECISION":
    case "KNOWLEDGE_DOCUMENT":
    case "INTERNAL_NOTE":
      return { ...base, knowledgeDocumentId: target.knowledgeDocumentId };
  }
}

async function readCityServiceLandings(client: Client): Promise<EditorialBackfillResolvedSource[]> {
  const rows = await client.cityServiceLanding.findMany({
    select: {
      id: true,
      slug: true,
      isActive: true,
      indexMode: true,
      canonicalUrl: true,
      customTitle: true,
      customDescription: true,
      customIntro: true,
      aiAnswerBlock: true,
      localProcessNotes: true,
      localDocumentNotes: true,
      contentScore: true,
      uniquenessScore: true,
      updatedAt: true,
      cityId: true,
      serviceAreaId: true,
      city: { select: { id: true, name: true } },
      serviceArea: { select: { id: true, title: true, shortDescription: true } }
    }
  });
  return rows.map((row) => {
    const contentMaterial = joinMaterial(row.slug, row.customTitle, row.customDescription, row.customIntro, row.aiAnswerBlock, row.localProcessNotes, row.localDocumentNotes);
    const metadataMaterial = joinMaterial(row.cityId, row.serviceAreaId, String(row.indexMode), row.canonicalUrl, String(row.contentScore), String(row.uniquenessScore));
    const title = row.customTitle ?? `${row.city?.name ?? "Yerel"} ${row.serviceArea?.title ?? "Hizmet"} Bilgilendirmesi`;
    return withFingerprints({
      sourceModel: "CityServiceLanding",
      rawPrimaryKey: row.id,
      updatedAt: row.updatedAt,
      normalizedStatus: row.isActive && String(row.indexMode) === "INDEX" ? "PUBLIC" : row.isActive ? "DRAFT_OR_NOINDEX" : "ARCHIVED_OR_INACTIVE",
      contentFingerprintMaterial: contentMaterial,
      sourceMetadataFingerprintMaterial: metadataMaterial,
      proposedContentFamily: "PROGRAMMATIC_LANDING",
      targetKind: "cityServiceLandingId",
      publicCandidate: row.isActive && String(row.indexMode) === "INDEX",
      draftCandidate: row.isActive && String(row.indexMode) !== "INDEX",
      archivedCandidate: !row.isActive,
      existingTargetLink: false,
      duplicateTargetDetected: false,
      orphanDetected: !row.city || !row.serviceArea,
      familyMismatchDetected: false,
      missingRequiredSource: false,
      sourceRequirementsSatisfied: true,
      contentScore: row.contentScore,
      uniquenessScore: row.uniquenessScore,
      authorPresent: false,
      proposedActorResolution: "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL",
      target: { contentFamily: "PROGRAMMATIC_LANDING", cityServiceLandingId: row.id },
      snapshot: {
        title,
        summary: row.customDescription ?? row.serviceArea?.shortDescription ?? null,
        content: nonEmpty(joinMaterial(row.customIntro, row.aiAnswerBlock, row.localProcessNotes, row.localDocumentNotes), title),
        structuredMetadata: safeMetadata("CityServiceLanding", "cityServiceLandingId", row.contentScore, row.uniquenessScore),
        contentHash: contentHash("CityServiceLanding", contentMaterial)
      }
    });
  });
}

async function readServiceAreas(client: Client): Promise<EditorialBackfillResolvedSource[]> {
  const rows = await client.serviceArea.findMany({
    select: { id: true, slug: true, title: true, shortDescription: true, longDescription: true, seoTitle: true, seoDescription: true, isPublished: true, cityTargetingEnabled: true, order: true, updatedAt: true }
  });
  return rows.map((row) => withFingerprints({
    sourceModel: "ServiceArea",
    rawPrimaryKey: row.id,
    updatedAt: row.updatedAt,
    normalizedStatus: row.isPublished ? "PUBLIC" : "DRAFT",
    contentFingerprintMaterial: joinMaterial(row.slug, row.title, row.shortDescription, row.longDescription, row.seoTitle, row.seoDescription),
    sourceMetadataFingerprintMaterial: joinMaterial(String(row.isPublished), String(row.cityTargetingEnabled), String(row.order)),
    proposedContentFamily: "SERVICE_AREA",
    targetKind: "serviceAreaId",
    publicCandidate: row.isPublished,
    draftCandidate: !row.isPublished,
    archivedCandidate: false,
    existingTargetLink: false,
    duplicateTargetDetected: false,
    orphanDetected: false,
    familyMismatchDetected: false,
    missingRequiredSource: false,
    sourceRequirementsSatisfied: true,
    contentScore: null,
    uniquenessScore: null,
    authorPresent: false,
    proposedActorResolution: "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL",
    target: { contentFamily: "SERVICE_AREA", serviceAreaId: row.id },
    snapshot: {
      title: row.title,
      summary: row.shortDescription,
      content: row.longDescription,
      structuredMetadata: safeMetadata("ServiceArea", "serviceAreaId", null, null),
      contentHash: contentHash("ServiceArea", joinMaterial(row.slug, row.title, row.longDescription))
    }
  }));
}

async function readArticles(client: Client): Promise<EditorialBackfillResolvedSource[]> {
  const rows = await client.article.findMany({
    select: { id: true, slug: true, title: true, excerpt: true, content: true, category: true, seoTitle: true, seoDescription: true, isPublished: true, publishedAt: true, authorId: true, updatedAt: true }
  });
  return rows.map((row) => withFingerprints({
    sourceModel: "Article",
    rawPrimaryKey: row.id,
    updatedAt: row.updatedAt,
    normalizedStatus: row.isPublished ? "PUBLIC" : "DRAFT",
    contentFingerprintMaterial: joinMaterial(row.slug, row.title, row.excerpt, row.content, row.category, row.seoTitle, row.seoDescription),
    sourceMetadataFingerprintMaterial: joinMaterial(String(row.isPublished), postgresTimestampText(row.publishedAt), row.authorId),
    proposedContentFamily: "ARTICLE",
    targetKind: "articleId",
    publicCandidate: row.isPublished,
    draftCandidate: !row.isPublished,
    archivedCandidate: false,
    existingTargetLink: false,
    duplicateTargetDetected: false,
    orphanDetected: false,
    familyMismatchDetected: false,
    missingRequiredSource: false,
    sourceRequirementsSatisfied: true,
    contentScore: null,
    uniquenessScore: null,
    authorPresent: row.authorId !== null,
    proposedActorResolution: row.authorId ? "USE_EXISTING_ACTIVE_AUTHOR" : "REQUIRE_MANUAL_ACTOR_SELECTION",
    target: { contentFamily: "ARTICLE", articleId: row.id },
    snapshot: {
      title: row.title,
      summary: row.excerpt,
      content: row.content,
      structuredMetadata: safeMetadata("Article", "articleId", null, null),
      contentHash: contentHash("Article", joinMaterial(row.slug, row.title, row.content))
    }
  }));
}

async function readFaqs(client: Client): Promise<EditorialBackfillResolvedSource[]> {
  const rows = await client.fAQ.findMany({
    select: { id: true, question: true, answer: true, category: true, isPublished: true, order: true, serviceAreaId: true, updatedAt: true, serviceArea: { select: { id: true } } }
  });
  return rows.map((row) => withFingerprints({
    sourceModel: "FAQ",
    rawPrimaryKey: row.id,
    updatedAt: row.updatedAt,
    normalizedStatus: row.isPublished ? "PUBLIC" : "DRAFT",
    contentFingerprintMaterial: joinMaterial(row.question, row.answer, row.category),
    sourceMetadataFingerprintMaterial: joinMaterial(row.serviceAreaId, String(row.isPublished), String(row.order)),
    proposedContentFamily: "FAQ",
    targetKind: "faqId",
    publicCandidate: row.isPublished,
    draftCandidate: !row.isPublished,
    archivedCandidate: false,
    existingTargetLink: false,
    duplicateTargetDetected: false,
    orphanDetected: row.serviceAreaId !== null && !row.serviceArea,
    familyMismatchDetected: false,
    missingRequiredSource: false,
    sourceRequirementsSatisfied: true,
    contentScore: null,
    uniquenessScore: null,
    authorPresent: false,
    proposedActorResolution: "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL",
    target: { contentFamily: "FAQ", faqId: row.id },
    snapshot: {
      title: row.question,
      summary: row.category,
      content: row.answer,
      structuredMetadata: safeMetadata("FAQ", "faqId", null, null),
      contentHash: contentHash("FAQ", joinMaterial(row.question, row.answer))
    }
  }));
}

async function readGlossaryTerms(client: Client): Promise<EditorialBackfillResolvedSource[]> {
  const rows = await client.glossaryTerm.findMany({
    select: { id: true, slug: true, term: true, definition: true, content: true, seoTitle: true, seoDescription: true, isPublished: true, updatedAt: true }
  });
  return rows.map((row) => withFingerprints({
    sourceModel: "GlossaryTerm",
    rawPrimaryKey: row.id,
    updatedAt: row.updatedAt,
    normalizedStatus: row.isPublished ? "PUBLIC" : "DRAFT",
    contentFingerprintMaterial: joinMaterial(row.slug, row.term, row.definition, row.content, row.seoTitle, row.seoDescription),
    sourceMetadataFingerprintMaterial: String(row.isPublished),
    proposedContentFamily: "GLOSSARY_TERM",
    targetKind: "glossaryTermId",
    publicCandidate: row.isPublished,
    draftCandidate: !row.isPublished,
    archivedCandidate: false,
    existingTargetLink: false,
    duplicateTargetDetected: false,
    orphanDetected: false,
    familyMismatchDetected: false,
    missingRequiredSource: false,
    sourceRequirementsSatisfied: true,
    contentScore: null,
    uniquenessScore: null,
    authorPresent: false,
    proposedActorResolution: "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL",
    target: { contentFamily: "GLOSSARY_TERM", glossaryTermId: row.id },
    snapshot: {
      title: row.term,
      summary: row.definition,
      content: row.content ?? row.definition,
      structuredMetadata: safeMetadata("GlossaryTerm", "glossaryTermId", null, null),
      contentHash: contentHash("GlossaryTerm", joinMaterial(row.slug, row.term, row.definition, row.content))
    }
  }));
}

async function readKnowledgeDocuments(client: Client): Promise<EditorialBackfillResolvedSource[]> {
  const rows = await client.knowledgeDocument.findMany({
    select: { id: true, slug: true, title: true, summary: true, content: true, sourceType: true, sourceName: true, sourceUrl: true, sourceDate: true, authority: true, categoryId: true, createdById: true, isPublished: true, deletedAt: true, updatedAt: true, category: { select: { id: true } } }
  });
  return rows.map((row) => {
    const family = familyForKnowledgeSource(String(row.sourceType));
    const missingSource = knowledgeMissingSource(family, String(row.sourceType), row);
    return withFingerprints({
      sourceModel: "KnowledgeDocument",
      rawPrimaryKey: row.id,
      updatedAt: row.updatedAt,
      normalizedStatus: row.deletedAt ? "ARCHIVED" : row.isPublished ? "PUBLIC" : "DRAFT",
      contentFingerprintMaterial: joinMaterial(row.slug, row.title, row.summary, row.content),
      sourceMetadataFingerprintMaterial: joinMaterial(String(row.sourceType), row.sourceName, row.sourceUrl, postgresTimestampText(row.sourceDate), row.authority, row.categoryId),
      proposedContentFamily: family,
      targetKind: "knowledgeDocumentId",
      publicCandidate: row.isPublished && !row.deletedAt,
      draftCandidate: !row.isPublished && !row.deletedAt,
      archivedCandidate: row.deletedAt !== null,
      existingTargetLink: false,
      duplicateTargetDetected: false,
      orphanDetected: row.categoryId !== null && !row.category,
      familyMismatchDetected: false,
      missingRequiredSource: missingSource,
      sourceRequirementsSatisfied: !missingSource,
      contentScore: null,
      uniquenessScore: null,
      authorPresent: row.createdById !== null,
      proposedActorResolution: row.createdById ? "USE_EXISTING_ACTIVE_AUTHOR" : "SYSTEM_IMPORT_WITHOUT_LEGAL_APPROVAL",
      target: { contentFamily: family, knowledgeDocumentId: row.id },
      snapshot: {
        title: row.title,
        summary: row.summary,
        content: row.content,
        structuredMetadata: safeMetadata("KnowledgeDocument", "knowledgeDocumentId", null, null),
        contentHash: contentHash("KnowledgeDocument", joinMaterial(row.slug, row.title, row.content, String(row.sourceType)))
      }
    });
  });
}

function withFingerprints<T extends EditorialBackfillResolvedSource>(row: T): T {
  return row;
}

function stateFingerprintForSource(source: EditorialBackfillSourceRow) {
  return createSourceStateFingerprint({
    sourceModel: source.sourceModel,
    rawPrimaryKey: source.rawPrimaryKey,
    normalizedStatus: source.normalizedStatus,
    normalizedUpdatedAt: source.updatedAt ? new Date(source.updatedAt).toISOString() : "",
    normalizedContentHash: sha256(["editorial-backfill-content-v1", normalizeMaterial(source.contentFingerprintMaterial)]),
    normalizedSourceMetadataHash: sha256(["editorial-backfill-source-metadata-v1", normalizeMaterial(source.sourceMetadataFingerprintMaterial)])
  });
}

function familyForKnowledgeSource(sourceType: string): Extract<EditorialContentFamily, "PETITION_TEMPLATE" | "DOCUMENT_TEMPLATE" | "COURT_DECISION" | "KNOWLEDGE_DOCUMENT" | "INTERNAL_NOTE"> {
  if (sourceType === "PETITION") return "PETITION_TEMPLATE";
  if (sourceType === "TEMPLATE") return "DOCUMENT_TEMPLATE";
  if (["SUPREME_COURT", "COUNCIL_OF_STATE", "CONSTITUTIONAL_COURT", "ECHR"].includes(sourceType)) return "COURT_DECISION";
  if (sourceType === "NOTE") return "INTERNAL_NOTE";
  return "KNOWLEDGE_DOCUMENT";
}

function knowledgeMissingSource(family: EditorialContentFamily, sourceType: string, row: { sourceName: string | null; sourceUrl: string | null; sourceDate: Date | null; authority: string | null }) {
  if (family === "INTERNAL_NOTE") return false;
  if (family === "COURT_DECISION") return !row.sourceName || !row.sourceUrl || !row.sourceDate || !row.authority;
  return sourceType !== "NOTE" && !row.sourceName && !row.sourceUrl;
}

function safeMetadata(sourceModel: EditorialBackfillSourceModel, targetKind: string, contentScore: number | null, uniquenessScore: number | null): Prisma.InputJsonObject {
  return { sourceModel, targetKind, contentScore, uniquenessScore, importedFor: "legal_reapproval" };
}

function fingerprintRows(rows: readonly EditorialBackfillSourceRow[], namespace: string) {
  return sha256(rows
    .map((row) => `${row.sourceModel}:${createSourceIdentityFingerprint(row.sourceModel, row.rawPrimaryKey)}:${stateFingerprintForSource(row)}:${row.normalizedStatus}`)
    .sort()
    .map((part) => `${namespace}:${part}`));
}

function contentHash(sourceModel: string, material: string) {
  return sha256(["editorial-backfill-revision-content-v1", sourceModel, normalizeMaterial(material)]);
}

function sha256(parts: readonly string[]) {
  return createHash("sha256").update(parts.join("\u001f")).digest("hex");
}

function normalizeMaterial(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function joinMaterial(...parts: Array<string | number | boolean | null | undefined>) {
  return parts.map((part) => part ?? "").join("|");
}

function safeErrorDetails(error: unknown): Record<string, string | number | boolean | null> {
  if (!isRecord(error)) return {};
  const result: Record<string, string | number | boolean | null> = {};
  if (typeof error.name === "string") result.name = error.name;
  if (typeof error.code === "string") result.code = error.code;
  if (typeof error.clientVersion === "string") result.clientVersion = error.clientVersion;
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function postgresTimestampText(value: Date | null | undefined) {
  if (!value) return "";
  const iso = value.toISOString();
  const withoutZone = iso.endsWith("Z") ? iso.slice(0, -1) : iso;
  const compact = withoutZone.replace("T", " ");
  return compact.endsWith(".000") ? compact.slice(0, -4) : compact;
}

function nonEmpty(value: string, fallback: string) {
  return value.trim() ? value : fallback;
}

function batchNumbersFromManifest(manifest: EditorialBackfillManifest) {
  return [...new Set(manifest.entries.flatMap((entry) => entry.batchNumber ? [entry.batchNumber] : []))].sort((left, right) => left - right);
}

function assertLegacyStable(before: EditorialBackfillLegacySnapshot, after: EditorialBackfillLegacySnapshot, createdCount: number) {
  if (JSON.stringify(before.rowCounts) !== JSON.stringify(after.rowCounts)) {
    throw backfillExecutorError("BATCH_TRANSACTION_FAILED", "Legacy row counts changed.");
  }
  if (before.legacyFingerprint !== after.legacyFingerprint || before.publicServingFingerprint !== after.publicServingFingerprint) {
    throw backfillExecutorError("BATCH_TRANSACTION_FAILED", "Legacy fingerprints changed.");
  }
  if (after.auditLogCount !== before.auditLogCount + createdCount) {
    throw backfillExecutorError("BATCH_TRANSACTION_FAILED", "AuditLog count did not increase by the expected backfill event count.");
  }
}

function assertExecutorEnvironment(target: EditorialBackfillExecutorInput["target"]) {
  if (target === "STAGING") {
    assertStagingExecutorEnvironment();
    return;
  }
  assertDisposableExecutorEnvironment();
}

function assertDisposableExecutorEnvironment() {
  if (process.env.EDITORIAL_DISPOSABLE_BACKFILL_EXECUTOR_APPROVED !== "true") {
    throw backfillExecutorError("ENVIRONMENT_NOT_DISPOSABLE", "Disposable backfill executor approval is required.");
  }
  for (const flag of WRITE_APPROVAL_FLAGS) {
    if (process.env[flag] === "true") throw backfillExecutorError("WRITE_APPROVAL_FORBIDDEN", "Real staging or production write approval flag is forbidden.");
  }
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) {
      throw backfillExecutorError("ENVIRONMENT_NOT_DISPOSABLE", "Executor accepts only local disposable PostgreSQL URLs.");
    }
    if (["3010", "3011"].includes(parsed.port)) {
      throw backfillExecutorError("ENVIRONMENT_NOT_DISPOSABLE", "Executor must not use protected presentation ports.");
    }
  }
}

function assertStagingExecutorEnvironment() {
  if (process.env.EDITORIAL_STAGING_BACKFILL_APPROVED !== "true") {
    throw backfillExecutorError("WRITE_APPROVAL_FORBIDDEN", "Staging backfill executor approval is required.");
  }
  for (const flag of STAGING_FORBIDDEN_APPROVAL_FLAGS) {
    if (process.env[flag] === "true") throw backfillExecutorError("WRITE_APPROVAL_FORBIDDEN", "Forbidden approval flag is present.");
  }
  if (process.env.APP_ENV !== "staging") {
    throw backfillExecutorError("ENVIRONMENT_NOT_DISPOSABLE", "Staging backfill executor requires APP_ENV=staging.");
  }
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    if (["127.0.0.1", "localhost"].includes(parsed.hostname)) {
      throw backfillExecutorError("ENVIRONMENT_NOT_DISPOSABLE", "Staging backfill executor rejects local database URLs.");
    }
  }
}

function emptyManifestContract(): EditorialBackfillManifest {
  return {
    manifestVersion: "editorial-backfill-manifest-v1",
    generatedAt: "2026-01-01T00:00:00.000Z",
    environment: "staging",
    projectFingerprint: "d895b635c25f",
    postgresMajor: 17,
    appliedMigrationCount: 6,
    sourceSnapshotFingerprint: "",
    manifestChecksum: "",
    totalLegacyCandidates: 0,
    totalPublicCandidates: 0,
    totalManifestEntries: 0,
    batchSize: 10,
    batchCount: 0,
    plannerVersion: "editorial-backfill-planner-v1",
    editorialTablesExpectedEmpty: true,
    writeOperationsPerformed: 0,
    summary: {
      bySourceModel: { CityServiceLanding: 0, ServiceArea: 0, Article: 0, FAQ: 0, GlossaryTerm: 0, KnowledgeDocument: 0 },
      publicBySourceModel: { CityServiceLanding: 0, ServiceArea: 0, Article: 0, FAQ: 0, GlossaryTerm: 0, KnowledgeDocument: 0 },
      planActions: { CREATE_ITEM_AND_REVISION: 0, SKIP_ALREADY_LINKED: 0, BLOCK_DUPLICATE_TARGET: 0, BLOCK_ORPHAN: 0, BLOCK_FAMILY_MISMATCH: 0, BLOCK_MISSING_REQUIRED_SOURCE: 0, MANUAL_REVIEW_REQUIRED: 0, ARCHIVED_NO_PUBLICATION: 0, PRIVATE_INTERNAL_NOTE: 0 },
      reviewDispositions: { LEGACY_PUBLIC_REAPPROVAL_REQUIRED: 0, STANDARD_REVIEW_REQUIRED: 0, PRIVATE_REVIEW_REQUIRED: 0, NO_REVIEW_ARCHIVED: 0, BLOCKED: 0 },
      initialWorkflowStatuses: {},
      contentFamilies: {},
      safeCreateCandidates: 0,
      reapprovalRequired: 0,
      manualReview: 0,
      duplicateBlockers: 0,
      orphanBlockers: 0,
      familyMismatchBlockers: 0,
      missingSourceBlockers: 0,
      privateInternalNotes: 0,
      approvalRecordsProposed: 0,
      publicationRecordsProposed: 0
    },
    entries: []
  };
}

export const editorialBackfillAuditAction = BACKFILL_AUDIT_ACTION;
