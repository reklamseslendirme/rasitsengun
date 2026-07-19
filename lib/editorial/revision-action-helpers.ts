import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { authSecretBytes } from "@/lib/auth/secret";
import type { SessionPayload } from "@/lib/auth/session";
import { editorialRevisionMutationFeatureFlag } from "@/lib/editorial/revision-workflow-types";

const csrfPurpose = "editorial-revision-workflow";

export function createEditorialRevisionIdempotencyKey(operation: "revision" | "changes") {
  return `${operation}:${randomUUID()}`;
}

export function createEditorialRevisionCsrfToken(session: Pick<SessionPayload, "sub" | "role">, itemId: string) {
  const payload = `${csrfPurpose}:${session.sub}:${session.role}:${itemId}`;
  return `${payload}:${hmac(payload)}`;
}

export function editorialRevisionMutationUiEnabled() {
  if (process.env[editorialRevisionMutationFeatureFlag] !== "true") return false;
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production" || process.env.APP_ENV === "staging") return false;
  return true;
}

export function verifyEditorialRevisionCsrfToken(token: string, session: Pick<SessionPayload, "sub" | "role">, itemId: string) {
  const expected = createEditorialRevisionCsrfToken(session, itemId);
  const left = Buffer.from(token);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function hmac(value: string) {
  return createHmac("sha256", authSecretBytes()).update(value).digest("hex");
}
