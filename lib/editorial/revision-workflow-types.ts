import type { Prisma, Role } from "@prisma/client";
import type { EditorialWorkflowStatus } from "@/lib/editorial/workflow-contract";

export const editorialRevisionMutationFeatureFlag = "EDITORIAL_REVISION_MUTATIONS_ENABLED";

export type EditorialRevisionMutationCapability =
  | "review_center_read"
  | "revision_create"
  | "changes_request"
  | "legal_approval"
  | "publication";

export type EditorialRevisionActor = {
  userId: string;
  role: Role;
};

export type EditorialRevisionMutationEnvironment = {
  env: Record<string, string | undefined>;
  databaseUrl?: string | null;
};

export type EditorialRevisionMutationContext = {
  actor: EditorialRevisionActor;
  originVerified: boolean;
  csrfVerified: boolean;
  environment?: EditorialRevisionMutationEnvironment;
};

export type RequestEditorialChangesWorkflowInput = {
  itemId: string;
  expectedItemVersion: number;
  expectedCurrentRevisionNumber: number;
  reason: string;
  idempotencyKey: string;
  context: EditorialRevisionMutationContext;
};

export type CreateHumanEditorialRevisionInput = {
  itemId: string;
  expectedItemVersion: number;
  expectedCurrentRevisionNumber: number;
  title: string;
  summary: string | null;
  content: string;
  changeSummary: string;
  idempotencyKey: string;
  context: EditorialRevisionMutationContext;
};

export type ReviewEditorialRevisionDecision = "APPROVED" | "CHANGES_REQUESTED" | "REJECTED";

export type ReviewEditorialRevisionInput = {
  itemId: string;
  expectedItemVersion: number;
  expectedCurrentRevisionNumber: number;
  decision: ReviewEditorialRevisionDecision;
  reason: string | null;
  idempotencyKey: string;
  context: EditorialRevisionMutationContext;
};

export type PublishEditorialRevisionInput = {
  itemId: string;
  expectedItemVersion: number;
  expectedCurrentRevisionNumber: number;
  idempotencyKey: string;
  context: EditorialRevisionMutationContext;
};

export type EditorialRevisionWorkflowResult = {
  editorialItemId: string;
  status: EditorialWorkflowStatus;
  version: number;
  currentRevisionNumber: number;
  revisionNumber: number;
  replayed: boolean;
};

export type EditorialRevisionWorkflowClient = {
  $transaction: <T>(operation: (tx: Prisma.TransactionClient) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }) => Promise<T>;
};
