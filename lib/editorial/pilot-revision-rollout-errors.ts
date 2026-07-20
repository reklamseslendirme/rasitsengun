export const pilotRevisionRolloutErrorCodes = [
  "FEATURE_DISABLED",
  "STAGING_WRITE_APPROVAL_REQUIRED",
  "DISPOSABLE_APPROVAL_REQUIRED",
  "FORBIDDEN_APPROVAL_PRESENT",
  "PRODUCTION_TARGET_REJECTED",
  "TARGET_ENVIRONMENT_MISMATCH",
  "MANIFEST_MISMATCH",
  "PRIMARY_PILOT_MISSING",
  "PILOT_MANIFEST_STALE",
  "ACTOR_NOT_FOUND",
  "ACTOR_AMBIGUOUS",
  "ACTOR_ROLE_NOT_ALLOWED",
  "IDEMPOTENCY_CONFLICT",
  "EDITORIAL_CONFLICT",
  "AUDIT_WRITE_FAILED",
  "FINAL_INVARIANT_FAILED",
  "INJECTED_FAILURE",
  "TRANSACTION_FAILED"
] as const;

export type PilotRevisionRolloutErrorCode = (typeof pilotRevisionRolloutErrorCodes)[number];

export class PilotRevisionRolloutError extends Error {
  readonly code: PilotRevisionRolloutErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, string | number | boolean | null>;

  constructor(
    code: PilotRevisionRolloutErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "PilotRevisionRolloutError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}

export function pilotRevisionRolloutError(
  code: PilotRevisionRolloutErrorCode,
  message: string,
  options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
) {
  return new PilotRevisionRolloutError(code, message, options);
}

export function isPilotRevisionRolloutError(error: unknown): error is PilotRevisionRolloutError {
  return error instanceof PilotRevisionRolloutError;
}
