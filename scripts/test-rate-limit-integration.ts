import assert from "node:assert/strict";
import { MemoryObservabilityProvider } from "../lib/observability/providers";
import { setObservabilityProviderForTesting } from "../lib/observability/reporter";
import { securityEventTypes } from "../lib/observability/events";
import { createMemoryRateLimitProvider } from "../lib/rate-limit/memory-provider";
import { setRateLimitProviderForTesting } from "../lib/rate-limit/provider";
import { enforceRateLimit } from "../lib/rate-limit/limiter";
import { rateLimitExceededResponse } from "../lib/rate-limit/response";
import { createUnconfiguredRateLimitProvider } from "../lib/rate-limit/unconfigured-provider";

let assertions = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  const previous = { ...process.env };
  try {
    Object.assign(process.env, {
      APP_ENV: "local",
      NODE_ENV: "test",
      RATE_LIMIT_PROVIDER: "memory",
      RATE_LIMIT_HASH_SECRET: "integration-secret",
      RATE_LIMIT_TRUST_PROXY: "true",
      RATE_LIMIT_DRY_RUN: "false"
    });
    await verifyLimitExceededResponse();
    await verifyProviderUnavailableFailModes();
    await verifyDryRun();
    console.log(`Rate-limit integration tests passed (${assertions} checks).`);
  } finally {
    setRateLimitProviderForTesting(null);
    setObservabilityProviderForTesting(null);
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
}

async function verifyLimitExceededResponse() {
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);
  setRateLimitProviderForTesting(createMemoryRateLimitProvider());
  const headers = new Headers({ "x-forwarded-for": "203.0.113.10" });
  for (let index = 0; index < 8; index += 1) {
    const decision = await enforceRateLimit({ policyId: "login", headers, route: "/api/login", method: "POST", identity: { login: "person@example.test" } });
    check(decision.allowed, "Login requests below limit must be allowed.");
  }
  const denied = await enforceRateLimit({ policyId: "login", headers, route: "/api/login", method: "POST", identity: { login: "person@example.test" } });
  check(!denied.allowed && denied.reason === "limit_exceeded", "Login over limit must be denied.");
  const response = rateLimitExceededResponse(denied);
  check(response.status === 429, "Limit exceeded response must be HTTP 429.");
  check(response.headers.get("Retry-After") !== null, "Retry-After header must be present.");
  check(response.headers.get("RateLimit-Limit") === "8", "RateLimit-Limit header must match policy.");
  const body = await response.text();
  check(!body.includes("203.0.113.10") && !body.includes("person@example.test"), "429 response must not expose raw identity.");
  const serializedEvents = JSON.stringify(observability.events);
  check(observability.events.some((event) => event.eventType === securityEventTypes.rateLimitExceeded), "Limit exceeded must emit observability event.");
  check(!serializedEvents.includes("203.0.113.10") && !serializedEvents.includes("person@example.test"), "Events must not expose raw IP or email.");
}

async function verifyProviderUnavailableFailModes() {
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);
  setRateLimitProviderForTesting(createUnconfiguredRateLimitProvider());
  const publicForm = await enforceRateLimit({ policyId: "contact_form", headers: new Headers(), route: "/iletisim", method: "POST", identity: { email: "person@example.test" } });
  check(publicForm.allowed && publicForm.failOpen, "Public form provider outage must fail open with event.");
  const upload = await enforceRateLimit({ policyId: "document_upload", headers: new Headers(), route: "/belge-yukle", method: "POST" });
  check(!upload.allowed && upload.reason === "configuration_invalid", "Upload invalid provider configuration must fail closed.");
  check(observability.events.some((event) => event.eventType === securityEventTypes.rateLimitConfigurationInvalid), "Invalid provider configuration must emit a distinct event.");
  check(observability.events.some((event) => event.eventType === securityEventTypes.rateLimitFailOpen), "Fail-open must emit event.");
}

async function verifyDryRun() {
  Object.assign(process.env, { RATE_LIMIT_DRY_RUN: "true" });
  setRateLimitProviderForTesting(createMemoryRateLimitProvider());
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);
  const headers = new Headers();
  for (let index = 0; index < 5; index += 1) {
    await enforceRateLimit({ policyId: "contact_form", headers, route: "/iletisim", method: "POST", identity: { phone: "0500 000 00 01" } });
  }
  const decision = await enforceRateLimit({ policyId: "contact_form", headers, route: "/iletisim", method: "POST", identity: { phone: "0500 000 00 01" } });
  check(decision.allowed && decision.dryRun && decision.reason === "dry_run_exceeded", "Dry-run must not block allowed policies.");
  check(observability.events.some((event) => event.eventType === securityEventTypes.rateLimitDryRunExceeded), "Dry-run exceeded must emit event.");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Rate-limit integration tests failed.");
  process.exitCode = 1;
});
