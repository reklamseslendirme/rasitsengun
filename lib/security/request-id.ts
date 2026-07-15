const requestIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,63}$/;

export const requestIdHeaderName = "x-request-id";

export function resolveRequestId(inbound?: string | null) {
  const candidate = inbound?.trim();
  if (candidate && requestIdPattern.test(candidate)) return candidate;
  return crypto.randomUUID();
}

export function isSafeRequestId(value: string | null | undefined) {
  return Boolean(value && requestIdPattern.test(value));
}
