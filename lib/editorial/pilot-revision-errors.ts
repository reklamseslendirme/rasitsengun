export const pilotRevisionErrorCodes = [
  "INVALID_INVENTORY",
  "BASELINE_MISMATCH",
  "NO_SAFE_PRIMARY_PILOT",
  "NON_DETERMINISTIC_MANIFEST",
  "MANIFEST_CONTAINS_SENSITIVE_DATA"
] as const;

export type PilotRevisionErrorCode = (typeof pilotRevisionErrorCodes)[number];

export class PilotRevisionError extends Error {
  readonly code: PilotRevisionErrorCode;

  constructor(code: PilotRevisionErrorCode, message: string) {
    super(message);
    this.name = "PilotRevisionError";
    this.code = code;
  }
}

export function pilotRevisionError(code: PilotRevisionErrorCode, message: string) {
  return new PilotRevisionError(code, message);
}
