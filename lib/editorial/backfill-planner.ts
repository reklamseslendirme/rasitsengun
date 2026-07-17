import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { EditorialContentFamily } from "@/lib/editorial/content-family-registry";

export const editorialBackfillPlanDecisions = [
  "CREATE_ITEM_AND_REVISION",
  "SKIP_ALREADY_LINKED",
  "BLOCK_DUPLICATE_TARGET",
  "BLOCK_ORPHAN",
  "BLOCK_FAMILY_MISMATCH",
  "BLOCK_MISSING_REQUIRED_SOURCE",
  "LEGACY_PUBLIC_REAPPROVAL_REQUIRED",
  "PRIVATE_INTERNAL_NOTE",
  "ARCHIVED_NO_PUBLICATION",
  "MANUAL_REVIEW_REQUIRED"
] as const;

export type EditorialBackfillPlanDecision = (typeof editorialBackfillPlanDecisions)[number];
export type EditorialBackfillSourceModel = "CityServiceLanding" | "ServiceArea" | "Article" | "FAQ" | "GlossaryTerm" | "KnowledgeDocument";

export type EditorialBackfillPlanRow = {
  sourceModel: EditorialBackfillSourceModel;
  sourceFingerprint: string;
  proposedFamily: EditorialContentFamily;
  proposedInitialStatus: "IDEA" | "AI_DRAFT" | "IN_REVIEW";
  proposedRevisionSource: "IMPORT" | "SYSTEM";
  decision: EditorialBackfillPlanDecision;
  blockers: string[];
  warnings: string[];
};

export type EditorialBackfillPlan = {
  generatedAt: string;
  summary: {
    totalLegacyRecords: number;
    active: number;
    publishedLike: number;
    draft: number;
    archived: number;
    candidates: number;
    blockers: number;
    alreadyLinked: number;
    reapprovalRequired: number;
  };
  rows: EditorialBackfillPlanRow[];
};

type LandingRow = { id: string; slug: string; isActive: boolean; indexMode: string; contentScore: number; uniquenessScore: number; editorialTargetLink: { id: string } | null };
type ServiceAreaRow = { id: string; slug: string; isPublished: boolean; editorialTargetLink: { id: string } | null };
type ArticleRow = { id: string; slug: string; isPublished: boolean; authorId: string | null; editorialTargetLink: { id: string } | null };
type FaqRow = { id: string; question: string; isPublished: boolean; editorialTargetLink: { id: string } | null };
type GlossaryRow = { id: string; slug: string; isPublished: boolean; editorialTargetLink: { id: string } | null };
type KnowledgeRow = { id: string; slug: string; sourceType: string; sourceName: string | null; sourceUrl: string | null; isPublished: boolean; deletedAt: Date | null; editorialTargetLink: { id: string } | null };

type ReadClient = {
  listCityServiceLandings: () => Promise<LandingRow[]>;
  listServiceAreas: () => Promise<ServiceAreaRow[]>;
  listArticles: () => Promise<ArticleRow[]>;
  listFaqs: () => Promise<FaqRow[]>;
  listGlossaryTerms: () => Promise<GlossaryRow[]>;
  listKnowledgeDocuments: () => Promise<KnowledgeRow[]>;
};

export async function planEditorialBackfill(client: PrismaClient, now: Date = new Date()): Promise<EditorialBackfillPlan> {
  return planEditorialBackfillWithReader(prismaBackfillReader(client), now);
}

export async function planEditorialBackfillWithReader(client: ReadClient, now: Date = new Date()): Promise<EditorialBackfillPlan> {
  const rows = [
    ...await planCityServiceLandings(client),
    ...await planServiceAreas(client),
    ...await planArticles(client),
    ...await planFaqs(client),
    ...await planGlossaryTerms(client),
    ...await planKnowledgeDocuments(client)
  ];
  const summary = {
    totalLegacyRecords: rows.length,
    active: rows.filter((row) => !row.warnings.includes("inactive")).length,
    publishedLike: rows.filter((row) => row.decision === "LEGACY_PUBLIC_REAPPROVAL_REQUIRED").length,
    draft: rows.filter((row) => row.warnings.includes("draft")).length,
    archived: rows.filter((row) => row.decision === "ARCHIVED_NO_PUBLICATION").length,
    candidates: rows.filter((row) => row.decision === "CREATE_ITEM_AND_REVISION").length,
    blockers: rows.filter((row) => row.blockers.length > 0 || row.decision.startsWith("BLOCK_")).length,
    alreadyLinked: rows.filter((row) => row.decision === "SKIP_ALREADY_LINKED").length,
    reapprovalRequired: rows.filter((row) => row.decision === "LEGACY_PUBLIC_REAPPROVAL_REQUIRED").length
  };
  return { generatedAt: now.toISOString(), summary, rows };
}

export function renderEditorialBackfillPlanSummary(plan: EditorialBackfillPlan) {
  return [
    "Editorial backfill dry-run plan",
    `Total legacy records: ${plan.summary.totalLegacyRecords}`,
    `Candidates: ${plan.summary.candidates}`,
    `Already linked: ${plan.summary.alreadyLinked}`,
    `Reapproval required: ${plan.summary.reapprovalRequired}`,
    `Blockers: ${plan.summary.blockers}`
  ].join("\n");
}

async function planCityServiceLandings(client: ReadClient): Promise<EditorialBackfillPlanRow[]> {
  const rows = await client.listCityServiceLandings();
  return rows.map((row) => legacyRow("CityServiceLanding", row.id, row.slug, "PROGRAMMATIC_LANDING", row.editorialTargetLink?.id ?? null, {
    published: row.isActive && row.indexMode === "INDEX",
    active: row.isActive,
    blockers: [...scoreBlockers(row.contentScore, row.uniquenessScore)]
  }));
}

async function planServiceAreas(client: ReadClient): Promise<EditorialBackfillPlanRow[]> {
  const rows = await client.listServiceAreas();
  return rows.map((row) => legacyRow("ServiceArea", row.id, row.slug, "SERVICE_AREA", row.editorialTargetLink?.id ?? null, { published: row.isPublished, active: true }));
}

async function planArticles(client: ReadClient): Promise<EditorialBackfillPlanRow[]> {
  const rows = await client.listArticles();
  return rows.map((row) => legacyRow("Article", row.id, row.slug, "ARTICLE", row.editorialTargetLink?.id ?? null, {
    published: row.isPublished,
    active: true,
    warnings: row.authorId ? [] : ["missing_author"]
  }));
}

async function planFaqs(client: ReadClient): Promise<EditorialBackfillPlanRow[]> {
  const rows = await client.listFaqs();
  return rows.map((row) => legacyRow("FAQ", row.id, row.question, "FAQ", row.editorialTargetLink?.id ?? null, { published: row.isPublished, active: true }));
}

async function planGlossaryTerms(client: ReadClient): Promise<EditorialBackfillPlanRow[]> {
  const rows = await client.listGlossaryTerms();
  return rows.map((row) => legacyRow("GlossaryTerm", row.id, row.slug, "GLOSSARY_TERM", row.editorialTargetLink?.id ?? null, { published: row.isPublished, active: true }));
}

async function planKnowledgeDocuments(client: ReadClient): Promise<EditorialBackfillPlanRow[]> {
  const rows = await client.listKnowledgeDocuments();
  return rows.map((row) => {
    const family = familyForKnowledgeSource(String(row.sourceType));
    const blockers = family ? [] : ["family_source_type_unmapped"];
    if (!row.sourceName && !row.sourceUrl) blockers.push("missing_source");
    return legacyRow("KnowledgeDocument", row.id, row.slug, family ?? "KNOWLEDGE_DOCUMENT", row.editorialTargetLink?.id ?? null, {
      published: row.isPublished,
      active: !row.deletedAt,
      blockers,
      privateDecision: family === "INTERNAL_NOTE" ? "PRIVATE_INTERNAL_NOTE" : undefined
    });
  });
}

function legacyRow(
  sourceModel: EditorialBackfillSourceModel,
  id: string,
  stableLabel: string,
  proposedFamily: EditorialContentFamily,
  existingLinkId: string | null,
  state: { published: boolean; active: boolean; blockers?: string[]; warnings?: string[]; privateDecision?: EditorialBackfillPlanDecision }
): EditorialBackfillPlanRow {
  const blockers = state.blockers ?? [];
  const warnings = [...(state.warnings ?? [])];
  if (!state.active) warnings.push("inactive");
  if (!state.published) warnings.push("draft");
  const decision = decide(existingLinkId, state.active, state.published, blockers, state.privateDecision);
  if (state.published && decision !== "SKIP_ALREADY_LINKED" && decision !== "PRIVATE_INTERNAL_NOTE") warnings.push("legacy_public_requires_lawyer_reapproval");
  return {
    sourceModel,
    sourceFingerprint: fingerprint(sourceModel, id, stableLabel),
    proposedFamily,
    proposedInitialStatus: "IN_REVIEW",
    proposedRevisionSource: "IMPORT",
    decision,
    blockers,
    warnings
  };
}

function decide(
  existingLinkId: string | null,
  active: boolean,
  published: boolean,
  blockers: string[],
  privateDecision: EditorialBackfillPlanDecision | undefined
): EditorialBackfillPlanDecision {
  if (existingLinkId) return "SKIP_ALREADY_LINKED";
  if (privateDecision) return privateDecision;
  if (!active) return "ARCHIVED_NO_PUBLICATION";
  if (blockers.includes("missing_source")) return "BLOCK_MISSING_REQUIRED_SOURCE";
  if (blockers.length > 0) return "MANUAL_REVIEW_REQUIRED";
  if (published) return "LEGACY_PUBLIC_REAPPROVAL_REQUIRED";
  return "CREATE_ITEM_AND_REVISION";
}

function familyForKnowledgeSource(sourceType: string): EditorialContentFamily | null {
  switch (sourceType) {
    case "PETITION":
      return "PETITION_TEMPLATE";
    case "TEMPLATE":
      return "DOCUMENT_TEMPLATE";
    case "SUPREME_COURT":
    case "COUNCIL_OF_STATE":
    case "CONSTITUTIONAL_COURT":
    case "ECHR":
      return "COURT_DECISION";
    case "NOTE":
      return "INTERNAL_NOTE";
    case "LAW":
    case "REGULATION":
    case "ARTICLE":
    case "SERVICE":
    case "FAQ":
    case "CALCULATOR":
    case "OTHER":
      return "KNOWLEDGE_DOCUMENT";
    default:
      return null;
  }
}

function scoreBlockers(contentScore: number, uniquenessScore: number) {
  const blockers: string[] = [];
  if (contentScore < 70) blockers.push("missing_content_score");
  if (uniquenessScore < 60) blockers.push("missing_uniqueness_score");
  return blockers;
}

function fingerprint(sourceModel: string, id: string, label: string) {
  return createHash("sha256").update(`${sourceModel}:${id}:${label}`).digest("hex").slice(0, 24);
}

export type EditorialBackfillPlannerReadClient = ReadClient;

function prismaBackfillReader(client: PrismaClient): ReadClient {
  return {
    listCityServiceLandings: () => client.cityServiceLanding.findMany({
      select: { id: true, slug: true, isActive: true, indexMode: true, contentScore: true, uniquenessScore: true, editorialTargetLink: { select: { id: true } } },
      orderBy: { id: "asc" }
    }),
    listServiceAreas: () => client.serviceArea.findMany({
      select: { id: true, slug: true, isPublished: true, editorialTargetLink: { select: { id: true } } },
      orderBy: { id: "asc" }
    }),
    listArticles: () => client.article.findMany({
      select: { id: true, slug: true, isPublished: true, authorId: true, editorialTargetLink: { select: { id: true } } },
      orderBy: { id: "asc" }
    }),
    listFaqs: () => client.fAQ.findMany({
      select: { id: true, question: true, isPublished: true, editorialTargetLink: { select: { id: true } } },
      orderBy: { id: "asc" }
    }),
    listGlossaryTerms: () => client.glossaryTerm.findMany({
      select: { id: true, slug: true, isPublished: true, editorialTargetLink: { select: { id: true } } },
      orderBy: { id: "asc" }
    }),
    listKnowledgeDocuments: () => client.knowledgeDocument.findMany({
      select: { id: true, slug: true, sourceType: true, sourceName: true, sourceUrl: true, isPublished: true, deletedAt: true, editorialTargetLink: { select: { id: true } } },
      orderBy: { id: "asc" }
    })
  };
}
