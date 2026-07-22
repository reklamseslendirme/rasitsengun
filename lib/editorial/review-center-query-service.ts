import "server-only";

import type {
  EditorialContentFamily as PrismaEditorialContentFamily,
  EditorialRevisionSourceType,
  EditorialWorkflowStatus,
  Prisma
} from "@prisma/client";
import { db } from "@/lib/db/prisma";
import { editorialContentFamilies, getContentFamilyContract } from "@/lib/editorial/content-family-registry";
import { evaluatePublicationGate, type PublicationBlockingReason } from "@/lib/editorial/publication-gate";
import { editorialRevisionSourceTypes, editorialWorkflowStatuses, type EditorialRiskFlag } from "@/lib/editorial/workflow-contract";
import { reviewCenterError } from "@/lib/editorial/review-center-errors";
import {
  reviewCenterQualityBands,
  reviewCenterSortDirections,
  reviewCenterSortFields,
  reviewCenterUpdatedRanges,
  type ReviewCenterClient,
  type ReviewCenterDetail,
  type ReviewCenterFilters,
  type ReviewCenterGateView,
  type ReviewCenterHistoryEntry,
  type ReviewCenterListItem,
  type ReviewCenterListResult,
  type ReviewCenterQualityBand,
  type ReviewCenterReadRole,
  type ReviewCenterSummary
} from "@/lib/editorial/review-center-types";

const defaultPageSize = 20;
const maxSearchLength = 80;
const minSearchLength = 2;
const scoreSortFetchLimit = 500;
const scoreSortOrderBy: Prisma.EditorialItemOrderByWithRelationInput[] = [{ updatedAt: "desc" }, { id: "asc" }];
type SearchParamsInput = Record<string, string | string[] | undefined>;
const reviewTargetSelect = {
  contentFamily: true,
  cityServiceLanding: { select: { slug: true, isActive: true, indexMode: true, canonicalUrl: true, city: { select: { name: true, slug: true } }, serviceArea: { select: { title: true, slug: true } } } },
  serviceArea: { select: { title: true, slug: true, isPublished: true } },
  article: { select: { slug: true, isPublished: true, publishedAt: true } },
  faq: { select: { isPublished: true } },
  glossaryTerm: { select: { slug: true, isPublished: true } },
  knowledgeDocument: { select: { slug: true, isPublished: true, deletedAt: true } }
} as const satisfies Prisma.EditorialTargetLinkSelect;
const reviewListSelect = {
  id: true,
  version: true,
  contentFamily: true,
  workflowStatus: true,
  publicVisibilityAllowed: true,
  createdAt: true,
  updatedAt: true,
  target: { select: reviewTargetSelect },
  revisions: {
    orderBy: { revisionNumber: "desc" },
    take: 1,
    select: {
      id: true,
      revisionNumber: true,
      sourceType: true,
      title: true,
      summary: true,
      contentScore: true,
      uniquenessScore: true,
      structuredMetadata: true,
      createdAt: true
    }
  },
  approvals: {
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { editorialRevisionId: true, decision: true, invalidatedAt: true, createdAt: true, reviewedByUserId: true }
  },
  _count: { select: { approvals: true, publications: true } }
} as const satisfies Prisma.EditorialItemSelect;
const reviewDetailSelect = {
  id: true,
  version: true,
  contentFamily: true,
  workflowStatus: true,
  publicVisibilityAllowed: true,
  createdAt: true,
  updatedAt: true,
  target: { select: reviewTargetSelect },
  revisions: {
    orderBy: { revisionNumber: "desc" },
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
      createdAt: true
    }
  },
  approvals: {
    orderBy: { createdAt: "desc" },
    select: { editorialRevisionId: true, decision: true, invalidatedAt: true, reviewedByUserId: true, reason: true, createdAt: true, reviewedByUser: { select: { name: true, email: true } } }
  },
  publications: {
    orderBy: { createdAt: "desc" },
    select: { action: true, scheduledAt: true, publishedAt: true, createdAt: true, performedByUser: { select: { name: true, email: true } } }
  },
  _count: { select: { approvals: true, publications: true } }
} as const satisfies Prisma.EditorialItemSelect;
const reviewAuditSelect = { action: true, entityType: true, createdAt: true } as const satisfies Prisma.AuditLogSelect;

type TargetLinkWithRelations = Prisma.EditorialTargetLinkGetPayload<{ select: typeof reviewTargetSelect }>;
type RevisionListSelect = Prisma.EditorialRevisionGetPayload<{ select: typeof reviewListSelect.revisions.select }>;
type RevisionDetailSelect = Prisma.EditorialRevisionGetPayload<{ select: typeof reviewDetailSelect.revisions.select }>;
type ApprovalSelect = Prisma.EditorialApprovalGetPayload<{ select: typeof reviewDetailSelect.approvals.select }>;
type PublicationSelect = Prisma.EditorialPublicationGetPayload<{ select: typeof reviewDetailSelect.publications.select }>;
type AuditSelect = Prisma.AuditLogGetPayload<{ select: typeof reviewAuditSelect }>;
type ListRow = Prisma.EditorialItemGetPayload<{ select: typeof reviewListSelect }>;

export function canReadEditorialReviewCenter(role?: string | null): role is ReviewCenterReadRole {
  return role === "SUPER_ADMIN" || role === "ADMIN" || role === "LAWYER" || role === "EDITOR";
}

export function parseReviewCenterFilters(input: SearchParamsInput): ReviewCenterFilters {
  const page = parsePositiveInteger(value(input, "page") || "1", "INVALID_PAGINATION");
  const pageSize = parsePageSize(value(input, "pageSize"));
  const workflowStatus = optionalEnum(value(input, "status"), editorialWorkflowStatuses, "INVALID_FILTER");
  const contentFamily = optionalEnum(value(input, "family"), editorialContentFamilies, "INVALID_FILTER");
  const revisionSource = optionalEnum(value(input, "source"), editorialRevisionSourceTypes, "INVALID_FILTER");
  const contentScoreBand = optionalEnum(value(input, "contentBand"), reviewCenterQualityBands, "INVALID_FILTER");
  const uniquenessScoreBand = optionalEnum(value(input, "uniquenessBand"), reviewCenterQualityBands, "INVALID_FILTER");
  const updatedRange = optionalEnum(value(input, "updated"), reviewCenterUpdatedRanges, "INVALID_FILTER") ?? "all";
  const sort = optionalEnum(value(input, "sort"), reviewCenterSortFields, "INVALID_FILTER") ?? "updatedAt";
  const direction = optionalEnum(value(input, "direction"), reviewCenterSortDirections, "INVALID_FILTER") ?? "desc";
  const search = parseSearch(value(input, "q"));
  const publicationGate = optionalUnion(value(input, "gate"), ["ready", "blocked"] as const, "INVALID_FILTER");
  const legacyServing = optionalUnion(value(input, "legacy"), ["active", "inactive"] as const, "INVALID_FILTER");

  return {
    page,
    pageSize,
    workflowStatus,
    contentFamily,
    revisionSource,
    legalReapprovalRequired: parseBooleanFilter(value(input, "reapproval")),
    contentScoreBand,
    uniquenessScoreBand,
    missingContentScore: parseBooleanFilter(value(input, "missingContentScore")),
    missingUniquenessScore: parseBooleanFilter(value(input, "missingUniquenessScore")),
    missingSource: parseBooleanFilter(value(input, "missingSource")),
    publicationGate,
    legacyServing,
    updatedRange,
    search,
    sort,
    direction
  };
}

export async function getReviewCenterSummary(client: ReviewCenterClient = db): Promise<ReviewCenterSummary> {
  const rows = await client.editorialItem.findMany(listArgs({ page: 1, pageSize: 60, updatedRange: "all", sort: "updatedAt", direction: "desc" }, true));
  const items = rows.map(toListItem);
  return summarize(items);
}

export async function listReviewCenterItems(filters: ReviewCenterFilters, client: ReviewCenterClient = db): Promise<ReviewCenterListResult> {
  const scoreSorted = filters.sort === "contentScore" || filters.sort === "uniquenessScore";
  const queryCount = scoreSorted ? 2 : 2;
  const [total, rows] = await Promise.all([
    client.editorialItem.count({ where: whereForFilters(filters) }),
    client.editorialItem.findMany(listArgs(filters, scoreSorted))
  ]);
  const allItems = rows.map(toListItem).filter((item) => postFilters(item, filters));
  const items = scoreSorted
    ? sortByScore(allItems, filters).slice((filters.page - 1) * filters.pageSize, filters.page * filters.pageSize)
    : allItems;
  const effectiveTotal = scoreSorted ? allItems.length : total;
  return {
    items,
    total: effectiveTotal,
    page: filters.page,
    pageSize: filters.pageSize,
    pageCount: Math.max(1, Math.ceil(effectiveTotal / filters.pageSize)),
    activeFilterCount: activeFilterCount(filters),
    filters,
    queryCount
  };
}

export async function getReviewCenterDetail(editorialItemId: string, client: ReviewCenterClient = db): Promise<ReviewCenterDetail> {
  if (!editorialItemId || editorialItemId.length > 128) throw reviewCenterError("ITEM_NOT_FOUND", "İçerik bulunamadı.");
  const row = await client.editorialItem.findUnique({ where: { id: editorialItemId }, select: reviewDetailSelect });
  if (!row) throw reviewCenterError("ITEM_NOT_FOUND", "İçerik bulunamadı.");
  const current = row.revisions[0];
  if (!current) throw reviewCenterError("CURRENT_REVISION_MISSING", "Güncel revision bulunamadı.");
  const listItem = toListItem({
    ...row,
    revisions: [{
      revisionNumber: current.revisionNumber,
      id: current.id,
      sourceType: current.sourceType,
      title: current.title,
      summary: current.summary,
      contentScore: current.contentScore,
      uniquenessScore: current.uniquenessScore,
      structuredMetadata: current.structuredMetadata,
      createdAt: current.createdAt
    }]
  });
  const auditRows = await client.auditLog.findMany({
    where: { entityType: "EditorialItem", entityId: editorialItemId },
    orderBy: { createdAt: "desc" },
    select: reviewAuditSelect,
    take: 20
  });
  return {
    ...listItem,
    content: current.content,
    structuredMetadata: current.structuredMetadata,
    changeSummary: current.changeSummary,
    contentHash: current.contentHash,
    approvalCount: row._count.approvals,
    publicationCount: row._count.publications,
    revisions: row.revisions.map((revision) => ({
      revisionNumber: revision.revisionNumber,
      sourceType: revision.sourceType,
      title: revision.title,
      changeSummary: revision.changeSummary,
      contentScore: revision.contentScore,
      uniquenessScore: revision.uniquenessScore,
      createdAt: revision.createdAt
    })),
    approvals: row.approvals.map((approval) => ({ ...approval, reviewerLabel: userLabel(approval.reviewedByUser) })),
    publications: row.publications.map((publication) => ({ ...publication, performerLabel: userLabel(publication.performedByUser) })),
    auditHistory: buildHistory(row.revisions, row.approvals, row.publications, auditRows),
    targetState: targetExists(row.target) ? "LINKED" : "TARGET_MISSING",
    sourceSummary: sourceSummary(current.structuredMetadata, row.contentFamily),
    technicalSeo: technicalSeo(current.structuredMetadata, row.target, listItem.publicHref, listItem.legacyServingActive)
  };
}

export function contentQualityBand(score: number | null): ReviewCenterQualityBand {
  if (score === null) return "unmeasured";
  if (score >= 95) return "highest";
  if (score >= 85) return "strong";
  if (score >= 70) return "threshold";
  return "needs_improvement";
}

export function uniquenessQualityBand(score: number | null): ReviewCenterQualityBand {
  if (score === null) return "unmeasured";
  if (score >= 90) return "highest";
  if (score >= 75) return "strong";
  if (score >= 60) return "threshold";
  return "needs_improvement";
}

export function contentQualityLabel(score: number | null) {
  const band = contentQualityBand(score);
  if (band === "highest") return "En Yüksek Kalite";
  if (band === "strong") return "Güçlü";
  if (band === "threshold") return "Kabul Eşiğinde";
  if (band === "needs_improvement") return "İyileştirme Gerekli";
  return "Ölçülmemiş";
}

export function uniquenessQualityLabel(score: number | null) {
  const band = uniquenessQualityBand(score);
  if (band === "highest") return "Çok Yüksek Özgünlük";
  if (band === "strong") return "Güçlü Özgünlük";
  if (band === "threshold") return "Kabul Eşiğinde";
  if (band === "needs_improvement") return "İyileştirme Gerekli";
  return "Ölçülmemiş";
}

export function familyLabel(family: PrismaEditorialContentFamily) {
  const labels: Record<PrismaEditorialContentFamily, string> = {
    PROGRAMMATIC_LANDING: "Şehir + Hizmet Sayfası",
    SERVICE_AREA: "Hizmet Alanı",
    ARTICLE: "Makale",
    FAQ: "Sık Sorulan Soru",
    GLOSSARY_TERM: "Hukuk Sözlüğü",
    PETITION_TEMPLATE: "Dilekçe",
    DOCUMENT_TEMPLATE: "Şablon",
    COURT_DECISION: "Mahkeme Kararı",
    KNOWLEDGE_DOCUMENT: "Bilgi Belgesi",
    INTERNAL_NOTE: "İç Not"
  };
  return labels[family];
}

export function workflowStatusLabel(status: EditorialWorkflowStatus) {
  const labels: Record<EditorialWorkflowStatus, string> = {
    IDEA: "Fikir",
    AI_DRAFT: "AI Taslak",
    IN_REVIEW: "İnceleme Bekliyor",
    CHANGES_REQUESTED: "Düzeltme Bekliyor",
    APPROVED: "Onaylandı",
    SCHEDULED: "Planlandı",
    PUBLISHED: "Yayında",
    ARCHIVED: "Arşiv"
  };
  return labels[status];
}

export function sourceTypeLabel(source: EditorialRevisionSourceType | null) {
  if (!source) return "Revision yok";
  const labels: Record<EditorialRevisionSourceType, string> = {
    HUMAN: "İnsan",
    AI: "AI",
    IMPORT: "İçe Aktarım",
    SYSTEM: "Sistem"
  };
  return labels[source];
}

function listArgs(filters: ReviewCenterFilters, scoreSorted: boolean) {
  return {
    where: whereForFilters(filters),
    orderBy: scoreSorted ? scoreSortOrderBy : orderBy(filters),
    skip: scoreSorted ? 0 : (filters.page - 1) * filters.pageSize,
    take: scoreSorted ? scoreSortFetchLimit : filters.pageSize,
    select: reviewListSelect
  };
}

function whereForFilters(filters: ReviewCenterFilters): Prisma.EditorialItemWhereInput {
  const where: Prisma.EditorialItemWhereInput = {};
  if (filters.workflowStatus) where.workflowStatus = filters.workflowStatus;
  if (filters.contentFamily) where.contentFamily = filters.contentFamily;
  if (filters.revisionSource) where.revisions = { some: { sourceType: filters.revisionSource } };
  if (filters.search) {
    where.revisions = {
      some: {
        ...where.revisions?.some,
        OR: [
          { title: { contains: filters.search } },
          { summary: { contains: filters.search } }
        ]
      }
    };
  }
  const since = updatedSince(filters.updatedRange);
  if (since) where.updatedAt = { gte: since };
  return where;
}

function orderBy(filters: ReviewCenterFilters): Prisma.EditorialItemOrderByWithRelationInput[] {
  const direction = filters.direction;
  if (filters.sort === "createdAt") return [{ createdAt: direction }, { id: "asc" }];
  if (filters.sort === "contentFamily") return [{ contentFamily: direction }, { updatedAt: "desc" }, { id: "asc" }];
  if (filters.sort === "workflowStatus") return [{ workflowStatus: direction }, { updatedAt: "desc" }, { id: "asc" }];
  return [{ updatedAt: direction }, { id: "asc" }];
}

function toListItem(row: ListRow): ReviewCenterListItem {
  const current = row.revisions[0] ?? null;
  const contentScore = current?.contentScore ?? null;
  const uniquenessScore = current?.uniquenessScore ?? null;
  const pendingRemeasurement = requiresRemeasurement(current?.structuredMetadata ?? null);
  const gate = gateView(row, current);
  const source = sourceSummary(current?.structuredMetadata ?? null, row.contentFamily);
  const risks = riskFlagsFromMetadata(current?.structuredMetadata ?? null);
  return {
    editorialItemId: row.id,
    version: row.version,
    title: current?.title ?? "Revision bulunamadı",
    summary: current?.summary ?? null,
    contentFamily: row.contentFamily,
    familyLabel: familyLabel(row.contentFamily),
    workflowStatus: row.workflowStatus,
    workflowStatusLabel: workflowStatusLabel(row.workflowStatus),
    revisionNumber: current?.revisionNumber ?? null,
    revisionSource: current?.sourceType ?? null,
    contentScore,
    uniquenessScore,
    contentQualityBand: contentQualityBand(contentScore),
    uniquenessQualityBand: uniquenessQualityBand(uniquenessScore),
    contentQualityLabel: pendingRemeasurement ? "Yeniden Ölçüm Gerekli" : contentQualityLabel(contentScore),
    uniquenessQualityLabel: pendingRemeasurement ? "Yeniden Ölçüm Gerekli" : uniquenessQualityLabel(uniquenessScore),
    legalReapprovalRequired: !gate.checklist.legalApproval,
    sourceMissing: !source.satisfied,
    sourceStatusLabel: source.satisfied ? source.sourceTypeSummary : "Kaynak eksiği var",
    legalRiskLabel: risks.some((risk) => !risk.resolved && (risk.level === "HIGH" || risk.level === "CRITICAL")) ? "Yüksek risk kontrolü" : source.legalRiskLabel,
    lawyerChecklistCount: lawyerChecklistCount(current?.structuredMetadata ?? null),
    cityServiceLabel: cityServiceLabel(row.target),
    publicationGate: gate,
    legacyServingActive: legacyServingActive(row.target),
    publicHref: publicHref(row.target),
    updatedAt: row.updatedAt,
    createdAt: row.createdAt
  };
}

function gateView(row: ListRow, revision: RevisionListSelect | null): ReviewCenterGateView {
  const contentScore = revision?.contentScore ?? 0;
  const uniquenessScore = revision?.uniquenessScore ?? 0;
  const metadata = revision?.structuredMetadata ?? null;
  const source = sourceSummary(metadata, row.contentFamily);
  const technical = technicalSeo(metadata, row.target, publicHref(row.target), legacyServingActive(row.target));
  const riskFlags = riskFlagsFromMetadata(metadata);
  const currentApproval = currentLegalApproval(row, revision);
  const result = evaluatePublicationGate({
    workflowStatus: row.workflowStatus,
    legalApprovalPresent: Boolean(currentApproval),
    approvedByUserIdPresent: Boolean(currentApproval?.reviewedByUserId),
    approvedAtPresent: Boolean(currentApproval?.createdAt),
    currentRevisionMatchesApprovedRevision: Boolean(currentApproval),
    contentScore,
    uniquenessScore,
    sourceRequirementsSatisfied: source.satisfied,
    legalRiskFlagsResolved: riskFlags.every((risk) => risk.resolved || risk.level === "INFO"),
    riskFlags,
    technicalSeoPassed: technical.slugReady && technical.canonicalReady && technical.schemaReady && technical.internalLinksReady,
    canonicalValid: technical.canonicalReady,
    schemaValid: technical.schemaReady,
    slugValid: technical.slugReady,
    internalLinksValid: technical.internalLinksReady,
    noindexRequested: !row.publicVisibilityAllowed,
    scheduledAt: null,
    currentTime: new Date(),
    contentFamily: row.contentFamily,
    publicVisibilityAllowed: row.publicVisibilityAllowed && legacyServingActive(row.target)
  });
  const checklist = {
    currentRevision: Boolean(revision),
    contentScore: contentScore >= getContentFamilyContract(row.contentFamily).minimumContentScore,
    uniquenessScore: uniquenessScore >= getContentFamilyContract(row.contentFamily).minimumUniquenessScore,
    sourceRequirements: source.satisfied,
    legalRisk: !result.blockingReasons.includes("LEGAL_RISK_UNRESOLVED"),
    technicalSeo: !result.blockingReasons.includes("TECHNICAL_SEO_FAILED"),
    canonical: technical.canonicalReady,
    schema: technical.schemaReady,
    slug: technical.slugReady,
    internalLinks: technical.internalLinksReady,
    publicVisibility: row.publicVisibilityAllowed && legacyServingActive(row.target),
    legalApproval: Boolean(currentApproval),
    publicationCondition: row._count.publications > 0 || row.workflowStatus === "APPROVED" || row.workflowStatus === "SCHEDULED"
  };
  return {
    result,
    checklist,
    labels: gateLabels(result.blockingReasons),
    blockingReasons: result.blockingReasons,
    qualitySuitable: checklist.contentScore && checklist.uniquenessScore,
    legalApprovalPending: !checklist.legalApproval,
    technicalMissing: !checklist.technicalSeo || !checklist.canonical || !checklist.schema || !checklist.slug || !checklist.internalLinks,
    publishReady: result.allowed && checklist.legalApproval
  };
}

function currentLegalApproval(row: ListRow, revision: RevisionListSelect | null) {
  if (!revision) return null;
  return row.approvals.find((approval) =>
    approval.decision === "APPROVED" &&
    approval.invalidatedAt === null &&
    approval.editorialRevisionId === revision.id
  ) ?? null;
}

function sourceSummary(metadata: Prisma.JsonValue | null, family: PrismaEditorialContentFamily) {
  const contract = getContentFamilyContract(family);
  const record = isRecord(metadata) ? metadata : {};
  const importedFor = typeof record.importedFor === "string" ? record.importedFor : "";
  const sourceCount = Array.isArray(record.sources)
    ? record.sources.length
    : Array.isArray(record.sourceReferenceFingerprints)
      ? record.sourceReferenceFingerprints.length
      : importedFor === "legal_reapproval" ? 1 : 0;
  const satisfied = !contract.sourceRequired || sourceCount > 0;
  return {
    required: contract.sourceRequired,
    satisfied,
    sourceCount,
    sourceTypeSummary: sourceCount > 0 ? "Legacy kaynak snapshot" : "Kaynak kaydı yok",
    legalRiskLabel: satisfied ? "Hukuki risk incelemesi bekliyor" : "Kaynak eksiği var"
  };
}

function technicalSeo(metadata: Prisma.JsonValue | null, target: TargetLinkWithRelations | null, href: string | null, legacyActive: boolean) {
  const record = isRecord(metadata) ? metadata : {};
  return {
    slugReady: Boolean(href),
    canonicalReady: Boolean(href || target?.cityServiceLanding?.canonicalUrl),
    schemaReady: getContentFamilyContract(target?.contentFamily ?? "KNOWLEDGE_DOCUMENT").schemaTypes.length > 0,
    internalLinksReady: Array.isArray(record.internalLinks) ? record.internalLinks.length > 0 : legacyActive,
    sitemapIndexLegacyReady: legacyActive,
    canonicalPublicationReady: false
  };
}

function publicHref(target: TargetLinkWithRelations | null) {
  if (!target) return null;
  if (target.cityServiceLanding?.city?.slug && target.cityServiceLanding.slug) return `/${target.cityServiceLanding.city.slug}/${target.cityServiceLanding.slug}`;
  if (target.serviceArea?.slug) return `/hizmet-alanlari/${target.serviceArea.slug}`;
  if (target.article?.slug) return `/makaleler/${target.article.slug}`;
  if (target.faq) return "/sss";
  if (target.glossaryTerm?.slug) return `/hukuk-sozlugu/${target.glossaryTerm.slug}`;
  return null;
}

function cityServiceLabel(target: TargetLinkWithRelations | null) {
  if (target?.cityServiceLanding?.city?.name && target.cityServiceLanding.serviceArea?.title) {
    return `${target.cityServiceLanding.city.name} / ${target.cityServiceLanding.serviceArea.title}`;
  }
  if (target?.serviceArea?.title) return target.serviceArea.title;
  return null;
}

function legacyServingActive(target: TargetLinkWithRelations | null) {
  if (!target) return false;
  if (target.cityServiceLanding) return target.cityServiceLanding.isActive && target.cityServiceLanding.indexMode === "INDEX";
  if (target.serviceArea) return target.serviceArea.isPublished;
  if (target.article) return target.article.isPublished;
  if (target.faq) return target.faq.isPublished;
  if (target.glossaryTerm) return target.glossaryTerm.isPublished;
  if (target.knowledgeDocument) return target.knowledgeDocument.isPublished && !target.knowledgeDocument.deletedAt;
  return false;
}

function targetExists(target: TargetLinkWithRelations | null) {
  return Boolean(target && (target.cityServiceLanding || target.serviceArea || target.article || target.faq || target.glossaryTerm || target.knowledgeDocument));
}

function postFilters(item: ReviewCenterListItem, filters: ReviewCenterFilters) {
  if (filters.legalReapprovalRequired !== undefined && item.legalReapprovalRequired !== filters.legalReapprovalRequired) return false;
  if (filters.contentScoreBand && item.contentQualityBand !== filters.contentScoreBand) return false;
  if (filters.uniquenessScoreBand && item.uniquenessQualityBand !== filters.uniquenessScoreBand) return false;
  if (filters.missingContentScore !== undefined && (item.contentScore === null) !== filters.missingContentScore) return false;
  if (filters.missingUniquenessScore !== undefined && (item.uniquenessScore === null) !== filters.missingUniquenessScore) return false;
  if (filters.missingSource !== undefined && item.sourceMissing !== filters.missingSource) return false;
  if (filters.publicationGate === "ready" && !item.publicationGate.publishReady) return false;
  if (filters.publicationGate === "blocked" && item.publicationGate.publishReady) return false;
  if (filters.legacyServing === "active" && !item.legacyServingActive) return false;
  if (filters.legacyServing === "inactive" && item.legacyServingActive) return false;
  return true;
}

function sortByScore(items: ReviewCenterListItem[], filters: ReviewCenterFilters) {
  const direction = filters.direction === "asc" ? 1 : -1;
  const score = filters.sort === "contentScore"
    ? (item: ReviewCenterListItem) => item.contentScore
    : (item: ReviewCenterListItem) => item.uniquenessScore;
  return [...items].sort((a, b) => {
    const left = score(a);
    const right = score(b);
    if (left === right) return a.editorialItemId.localeCompare(b.editorialItemId);
    if (left === null) return 1;
    if (right === null) return -1;
    return (left - right) * direction;
  });
}

function summarize(items: ReviewCenterListItem[]): ReviewCenterSummary {
  const byFamily = emptyRecord(editorialContentFamilies);
  const byStatus = emptyRecord(editorialWorkflowStatuses);
  const byQualityBand = emptyRecord(reviewCenterQualityBands);
  const byUniquenessBand = emptyRecord(reviewCenterQualityBands);
  for (const item of items) {
    byFamily[item.contentFamily] += 1;
    byStatus[item.workflowStatus] += 1;
    byQualityBand[item.contentQualityBand] += 1;
    byUniquenessBand[item.uniquenessQualityBand] += 1;
  }
  return {
    totalItems: items.length,
    pendingReview: byStatus.IN_REVIEW,
    changesRequested: byStatus.CHANGES_REQUESTED,
    approved: byStatus.APPROVED,
    publicationReady: items.filter((item) => item.publicationGate.publishReady).length,
    published: items.filter((item) => item.workflowStatus === "PUBLISHED" || item.publicationGate.result.publicationMode === "PUBLISHED").length,
    sourceMissing: items.filter((item) => item.sourceMissing).length,
    needsQualityImprovement: items.filter((item) => item.contentQualityBand === "needs_improvement" || item.uniquenessQualityBand === "needs_improvement" || item.contentQualityBand === "unmeasured" || item.uniquenessQualityBand === "unmeasured").length,
    legalReapprovalRequired: items.filter((item) => item.legalReapprovalRequired).length,
    byFamily,
    byStatus,
    byQualityBand,
    byUniquenessBand
  };
}

function buildHistory(revisions: RevisionDetailSelect[], approvals: ApprovalSelect[], publications: PublicationSelect[], auditRows: AuditSelect[]): ReviewCenterHistoryEntry[] {
  return [
    ...revisions.map((revision) => ({
      kind: "REVISION" as const,
      label: `Revision ${revision.revisionNumber}`,
      description: `${sourceTypeLabel(revision.sourceType)} kaynağıyla oluşturuldu.`,
      createdAt: revision.createdAt
    })),
    ...approvals.map((approval) => ({
      kind: "APPROVAL" as const,
      label: "Avukat incelemesi",
      description: approval.reason ?? "Karar kaydı",
      decision: approval.decision,
      createdAt: approval.createdAt
    })),
    ...publications.map((publication) => ({
      kind: "PUBLICATION" as const,
      label: "Yayın kaydı",
      description: publication.action,
      action: publication.action,
      createdAt: publication.createdAt
    })),
    ...auditRows.map((audit) => ({
      kind: "AUDIT" as const,
      label: audit.action,
      description: audit.entityType,
      createdAt: audit.createdAt
    }))
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

function gateLabels(reasons: readonly PublicationBlockingReason[]) {
  if (reasons.length === 0) return ["Yayına hazır"];
  const labels: Record<PublicationBlockingReason, string> = {
    STATUS_NOT_APPROVED: "Hukuki onay bekliyor",
    LEGAL_APPROVAL_MISSING: "Avukat onayı yok",
    APPROVER_USER_MISSING: "Onaylayan kullanıcı yok",
    APPROVAL_DATE_MISSING: "Onay tarihi yok",
    APPROVED_REVISION_OUTDATED: "Onay güncel revision ile eşleşmiyor",
    CONTENT_SCORE_TOO_LOW: "İçerik kalite eşiği eksik",
    UNIQUENESS_SCORE_TOO_LOW: "Özgünlük eşiği eksik",
    SOURCE_REQUIREMENTS_NOT_MET: "Kaynak gereksinimi eksik",
    LEGAL_RISK_UNRESOLVED: "Hukuki risk kontrolü bekliyor",
    TECHNICAL_SEO_FAILED: "Teknik SEO kontrolü eksik",
    CANONICAL_INVALID: "Canonical hazır değil",
    SCHEMA_INVALID: "Schema hazır değil",
    SLUG_INVALID: "Slug hazır değil",
    INTERNAL_LINKS_INVALID: "İç link planı hazır değil",
    PUBLIC_VISIBILITY_DENIED: "Public visibility uygun değil",
    SCHEDULING_NOT_SUPPORTED: "Zamanlama desteklenmiyor",
    SCHEDULE_DATE_INVALID: "Zamanlama tarihi eksik",
    SCHEDULE_NOT_DUE: "Yayın zamanı gelmedi"
  };
  return reasons.map((reason) => labels[reason]);
}

function riskFlagsFromMetadata(metadata: Prisma.JsonValue | null): EditorialRiskFlag[] {
  if (!isRecord(metadata) || !Array.isArray(metadata.risks)) return [];
  const risks: EditorialRiskFlag[] = [];
  for (const item of metadata.risks) {
    if (!isRecord(item)) continue;
    const type = typeof item.type === "string" ? item.type : "UNSOURCED_LEGAL_CLAIM";
    const level = typeof item.level === "string" ? item.level : "LOW";
    const resolved = item.resolved === true;
    if (isRiskType(type) && isRiskLevel(level)) risks.push({ type, level, resolved, note: typeof item.note === "string" ? item.note : null });
  }
  return risks;
}

function requiresRemeasurement(metadata: Prisma.JsonValue | null) {
  if (!isRecord(metadata)) return false;
  return metadata.qualityEvaluation === "PENDING_REMEASUREMENT" || metadata.scoreState === "PENDING_REMEASUREMENT";
}

function lawyerChecklistCount(metadata: Prisma.JsonValue | null) {
  if (!isRecord(metadata)) return 0;
  const checklist = metadata.lawyerReviewChecklist ?? metadata.lawyerChecklist ?? metadata.avukatKontrolMaddeleri;
  return Array.isArray(checklist) ? checklist.length : 0;
}

function activeFilterCount(filters: ReviewCenterFilters) {
  return [
    filters.workflowStatus,
    filters.contentFamily,
    filters.revisionSource,
    filters.legalReapprovalRequired,
    filters.contentScoreBand,
    filters.uniquenessScoreBand,
    filters.missingContentScore,
    filters.missingUniquenessScore,
    filters.missingSource,
    filters.publicationGate,
    filters.legacyServing,
    filters.updatedRange !== "all" ? filters.updatedRange : undefined,
    filters.search
  ].filter((entry) => entry !== undefined && entry !== "").length;
}

function updatedSince(range: ReviewCenterFilters["updatedRange"]) {
  if (range === "all") return null;
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

function parsePageSize(raw: string): 20 | 40 | 60 {
  const valueToParse = raw || String(defaultPageSize);
  const parsed = parsePositiveInteger(valueToParse, "INVALID_PAGINATION");
  if (parsed === 20 || parsed === 40 || parsed === 60) return parsed;
  throw reviewCenterError("INVALID_PAGINATION", "Geçersiz sayfa boyutu.");
}

function parsePositiveInteger(raw: string, code: "INVALID_FILTER" | "INVALID_PAGINATION") {
  if (!/^\d+$/.test(raw)) throw reviewCenterError(code, "Geçersiz sayısal değer.");
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw reviewCenterError(code, "Geçersiz sayısal değer.");
  return parsed;
}

function parseSearch(raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length < minSearchLength || trimmed.length > maxSearchLength) throw reviewCenterError("INVALID_FILTER", "Arama uzunluğu geçersiz.");
  return trimmed;
}

function parseBooleanFilter(raw: string) {
  if (!raw) return undefined;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw reviewCenterError("INVALID_FILTER", "Geçersiz boolean filtre.");
}

function optionalEnum<T extends string>(raw: string, values: readonly T[], code: "INVALID_FILTER") {
  if (!raw) return undefined;
  for (const item of values) if (item === raw) return item;
  throw reviewCenterError(code, "Geçersiz filtre.");
}

function optionalUnion<T extends string>(raw: string, values: readonly T[], code: "INVALID_FILTER") {
  return optionalEnum(raw, values, code);
}

function value(input: SearchParamsInput, key: string) {
  const item = input[key];
  return Array.isArray(item) ? item[0] ?? "" : item ?? "";
}

function emptyRecord<T extends string>(keys: readonly T[]): Record<T, number> {
  const result = Object.fromEntries(keys.map((key) => [key, 0]));
  return result as Record<T, number>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRiskType(value: string): value is EditorialRiskFlag["type"] {
  return [
    "UNSOURCED_LEGAL_CLAIM",
    "OUTDATED_SOURCE",
    "INVALID_CITATION",
    "GUARANTEED_OUTCOME_LANGUAGE",
    "MISLEADING_DEADLINE",
    "JURISDICTION_MISMATCH",
    "CITY_CONTEXT_UNVERIFIED",
    "DUPLICATE_CONTENT",
    "PERSONAL_DATA_PRESENT",
    "PROHIBITED_ADVERTISING_LANGUAGE"
  ].includes(value);
}

function isRiskLevel(value: string): value is EditorialRiskFlag["level"] {
  return ["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(value);
}

function userLabel(user: { name: string | null; email: string }) {
  return user.name ?? user.email;
}
