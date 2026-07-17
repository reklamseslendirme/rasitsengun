import type { EditorialUserRole } from "@/lib/editorial/workflow-contract";

export const editorialContentFamilies = [
  "PROGRAMMATIC_LANDING",
  "SERVICE_AREA",
  "ARTICLE",
  "FAQ",
  "GLOSSARY_TERM",
  "PETITION_TEMPLATE",
  "DOCUMENT_TEMPLATE",
  "COURT_DECISION",
  "KNOWLEDGE_DOCUMENT",
  "INTERNAL_NOTE"
] as const;

export type EditorialContentFamily = (typeof editorialContentFamilies)[number];
export type EditorialIndexMode = "INDEX" | "NOINDEX";
export type EditorialSchemaType = "LegalService" | "Article" | "FAQPage" | "DefinedTerm" | "WebPage" | "BreadcrumbList";

export type ContentFamilyContract = {
  public: boolean;
  legalApprovalRequired: boolean;
  sourceRequired: boolean;
  seoRequired: boolean;
  sitemapEligible: boolean;
  schemaTypes: readonly EditorialSchemaType[];
  defaultIndexMode: EditorialIndexMode;
  allowedRoles: readonly EditorialUserRole[];
  supportsScheduling: boolean;
  supportsAiDraft: boolean;
  supportsRevision: boolean;
  minimumContentScore: number;
  minimumUniquenessScore: number;
  requiredMetadata: readonly string[];
};

const editorialRoles: readonly EditorialUserRole[] = ["SUPER_ADMIN", "ADMIN", "LAWYER", "EDITOR", "ASSISTANT"];
const publicDefaults: Omit<ContentFamilyContract, "schemaTypes"> = {
  public: true,
  legalApprovalRequired: true,
  sourceRequired: true,
  seoRequired: true,
  sitemapEligible: true,
  defaultIndexMode: "NOINDEX",
  allowedRoles: editorialRoles,
  supportsScheduling: true,
  supportsAiDraft: true,
  supportsRevision: true,
  minimumContentScore: 70,
  minimumUniquenessScore: 60,
  requiredMetadata: []
};

export const contentFamilyRegistry: Record<EditorialContentFamily, ContentFamilyContract> = {
  PROGRAMMATIC_LANDING: { ...publicDefaults, schemaTypes: ["LegalService", "FAQPage", "BreadcrumbList"], requiredMetadata: ["cityId", "serviceAreaId", "localContext"] },
  SERVICE_AREA: { ...publicDefaults, schemaTypes: ["LegalService", "FAQPage", "BreadcrumbList"] },
  ARTICLE: { ...publicDefaults, schemaTypes: ["Article", "BreadcrumbList"] },
  FAQ: { ...publicDefaults, schemaTypes: ["FAQPage"], supportsScheduling: false },
  GLOSSARY_TERM: { ...publicDefaults, schemaTypes: ["DefinedTerm", "BreadcrumbList"], supportsScheduling: false },
  PETITION_TEMPLATE: { ...publicDefaults, schemaTypes: ["WebPage", "BreadcrumbList"], requiredMetadata: ["jurisdiction", "templateVersion"] },
  DOCUMENT_TEMPLATE: { ...publicDefaults, schemaTypes: ["WebPage", "BreadcrumbList"], requiredMetadata: ["templateVersion"] },
  COURT_DECISION: {
    ...publicDefaults,
    schemaTypes: ["Article", "BreadcrumbList"],
    requiredMetadata: ["officialSource", "authority", "decisionDate", "caseNumber", "decisionNumber"]
  },
  KNOWLEDGE_DOCUMENT: {
    public: false,
    legalApprovalRequired: true,
    sourceRequired: true,
    seoRequired: false,
    sitemapEligible: false,
    schemaTypes: [],
    defaultIndexMode: "NOINDEX",
    allowedRoles: editorialRoles,
    supportsScheduling: false,
    supportsAiDraft: true,
    supportsRevision: true,
    minimumContentScore: 0,
    minimumUniquenessScore: 0,
    requiredMetadata: ["sourceType"]
  },
  INTERNAL_NOTE: {
    public: false,
    legalApprovalRequired: false,
    sourceRequired: false,
    seoRequired: false,
    sitemapEligible: false,
    schemaTypes: [],
    defaultIndexMode: "NOINDEX",
    allowedRoles: ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT"],
    supportsScheduling: false,
    supportsAiDraft: false,
    supportsRevision: true,
    minimumContentScore: 0,
    minimumUniquenessScore: 0,
    requiredMetadata: []
  }
};

export function getContentFamilyContract(family: EditorialContentFamily) {
  return contentFamilyRegistry[family];
}
