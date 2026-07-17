export const editorialPersistenceErrorCodes = [
  "EDITORIAL_ITEM_NOT_FOUND",
  "TARGET_NOT_FOUND",
  "TARGET_ALREADY_LINKED",
  "TARGET_FAMILY_MISMATCH",
  "INVALID_WORKFLOW_TRANSITION",
  "REVISION_NOT_FOUND",
  "REVISION_ITEM_MISMATCH",
  "REVISION_CONFLICT",
  "OPTIMISTIC_CONCURRENCY_CONFLICT",
  "APPROVAL_NOT_ALLOWED",
  "APPROVAL_ACTOR_NOT_ALLOWED",
  "APPROVAL_REVISION_OUTDATED",
  "PUBLICATION_NOT_ALLOWED",
  "PUBLICATION_GATE_BLOCKED",
  "SCHEDULE_DATE_INVALID",
  "ACTOR_NOT_FOUND",
  "ACTOR_INACTIVE",
  "ACTOR_ROLE_NOT_ALLOWED",
  "AUDIT_WRITE_FAILED",
  "TRANSACTION_FAILED",
  "INVALID_INPUT"
] as const;

export type EditorialPersistenceErrorCode = (typeof editorialPersistenceErrorCodes)[number];

export class EditorialPersistenceError extends Error {
  readonly code: EditorialPersistenceErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, string | number | boolean | null>;

  constructor(
    code: EditorialPersistenceErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "EditorialPersistenceError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}

export function editorialError(
  code: EditorialPersistenceErrorCode,
  message: string,
  options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
) {
  return new EditorialPersistenceError(code, message, options);
}

export function isEditorialPersistenceError(error: unknown): error is EditorialPersistenceError {
  return error instanceof EditorialPersistenceError;
}
