import type { Prisma } from "@prisma/client";
import type { EditorialPilotRevisionManifest } from "@/lib/editorial/pilot-revision-types";

export const pilotRevisionRolloutPhase = "7A-1C-2B-2" as const;
export const pilotRevisionActorIdentityFingerprint = "3dc1104408de6749" as const;

export const pilotRevisionRolloutFailurePoints = [
  "CHANGES_REQUEST_TRANSITION",
  "CHANGES_REQUEST_AUDIT",
  "REVISION_INSERT",
  "CURRENT_REVISION_UPDATE",
  "RESUBMIT_TRANSITION",
  "FINAL_AUDIT",
  "FINAL_INVARIANT"
] as const;

export type PilotRevisionRolloutFailurePoint = (typeof pilotRevisionRolloutFailurePoints)[number];
export type PilotRevisionRolloutTarget = "DISPOSABLE" | "STAGING";

export type PilotRevisionRolloutClient = {
  $transaction: <T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { isolationLevel?: Prisma.TransactionIsolationLevel; maxWait?: number; timeout?: number }
  ) => Promise<T>;
};

export type PilotRevisionRolloutInput = {
  manifest: EditorialPilotRevisionManifest;
  manifestByteSize: number;
  expectedManifestChecksum: string;
  expectedManifestByteSize: number;
  target: PilotRevisionRolloutTarget;
  environment?: Record<string, string | undefined>;
  databaseUrl?: string | null;
  failureInjection?: PilotRevisionRolloutFailurePoint;
};

export type PilotRevisionRolloutResult = {
  status: "APPLIED" | "ALREADY_APPLIED";
  itemIdentityFingerprint: string;
  targetIdentityFingerprint: string;
  actorIdentityFingerprint: string;
  finalWorkflowStatus: "IN_REVIEW";
  finalItemVersion: number;
  currentRevisionNumber: 2;
  revisionSource: "HUMAN";
  contentScore: null;
  uniquenessScore: null;
  qualityEvaluation: "PENDING_REMEASUREMENT";
  auditDelta: 0 | 3;
  createdRevisionCount: 0 | 1;
  alreadyAppliedCount: 0 | 1;
};
