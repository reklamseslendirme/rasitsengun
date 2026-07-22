export const editorialRevisionWorkflowErrorCodes = [
  "FEATURE_DISABLED",
  "REMOTE_STAGING_MUTATION_BLOCKED",
  "PRODUCTION_MUTATION_BLOCKED",
  "ACTOR_NOT_FOUND",
  "ACTOR_INACTIVE",
  "ACTOR_ROLE_NOT_ALLOWED",
  "EDITORIAL_ITEM_NOT_FOUND",
  "CURRENT_REVISION_MISSING",
  "REVISION_CONFLICT",
  "EDITORIAL_CONFLICT",
  "INVALID_WORKFLOW_TRANSITION",
  "INVALID_INPUT",
  "IDEMPOTENCY_KEY_REQUIRED",
  "IDEMPOTENCY_CONFLICT",
  "LEGAL_APPROVAL_MISSING",
  "PUBLICATION_GATE_BLOCKED",
  "AUDIT_WRITE_FAILED",
  "TRANSACTION_FAILED"
] as const;

export type EditorialRevisionWorkflowErrorCode = (typeof editorialRevisionWorkflowErrorCodes)[number];

export class EditorialRevisionWorkflowError extends Error {
  readonly code: EditorialRevisionWorkflowErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, string | number | boolean | null>;

  constructor(
    code: EditorialRevisionWorkflowErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "EditorialRevisionWorkflowError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? {};
  }
}

export function revisionWorkflowError(
  code: EditorialRevisionWorkflowErrorCode,
  message: string,
  options: { retryable?: boolean; details?: Record<string, string | number | boolean | null>; cause?: unknown } = {}
) {
  return new EditorialRevisionWorkflowError(code, message, options);
}

export function isEditorialRevisionWorkflowError(error: unknown): error is EditorialRevisionWorkflowError {
  return error instanceof EditorialRevisionWorkflowError;
}
