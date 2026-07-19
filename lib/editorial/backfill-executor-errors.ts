export const editorialBackfillExecutorErrorCodes = [
  "MANIFEST_CHECKSUM_MISMATCH",
  "SOURCE_SNAPSHOT_MISMATCH",
  "ENTRY_STATE_STALE",
  "ENTRY_NOT_RESOLVED",
  "ENTRY_RESOLUTION_AMBIGUOUS",
  "TARGET_MISSING",
  "TARGET_ALREADY_LINKED_CONFLICT",
  "TARGET_FAMILY_MISMATCH",
  "BATCH_TRANSACTION_FAILED",
  "AUDIT_WRITE_FAILED",
  "EXISTING_BACKFILL_CONFLICT",
  "ENVIRONMENT_NOT_DISPOSABLE",
  "WRITE_APPROVAL_FORBIDDEN",
  "INVALID_MANIFEST"
] as const;

export type EditorialBackfillExecutorErrorCode = (typeof editorialBackfillExecutorErrorCodes)[number];

export class EditorialBackfillExecutorError extends Error {
  readonly code: EditorialBackfillExecutorErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, string | number | boolean | null>;

  constructor(
    code: EditorialBackfillExecutorErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "EditorialBackfillExecutorError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}

export function backfillExecutorError(
  code: EditorialBackfillExecutorErrorCode,
  message: string,
  options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
) {
  return new EditorialBackfillExecutorError(code, message, options);
}

export function isEditorialBackfillExecutorError(error: unknown): error is EditorialBackfillExecutorError {
  return error instanceof EditorialBackfillExecutorError;
}
