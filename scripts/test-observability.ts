import assert from "node:assert/strict";
import { classifyRuntimeEnvironment } from "../lib/config/runtime-environment";
import { securityEventTypes, operationEventTypes, workflowEventTypes } from "../lib/observability/events";
import { MemoryObservabilityProvider, ConsoleObservabilityProvider, NoopObservabilityProvider, observabilityStatus } from "../lib/observability/providers";
import { buildObservabilityEvent, captureEvent, captureException, captureMetric, setObservabilityProviderForTesting } from "../lib/observability/reporter";
import { releaseInfo } from "../lib/observability/release";
import { redactObservabilityValue } from "../lib/observability/redaction";
import { shouldEmitEvent } from "../lib/observability/noise";

let assertions = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  await verifyProviders();
  verifyEventContract();
  verifyRedaction();
  verifySecurityOperationWorkflowEvents();
  verifyNoiseControl();
  console.log(`Observability tests passed (${assertions} checks).`);
}

async function verifyProviders() {
  const memory = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(memory);
  const event = await captureEvent({
    eventType: "test.event",
    category: "application",
    severity: "info",
    requestId: "request-2026",
    metadata: { email: "client@example.test" }
  });
  check(memory.events.length === 1, "Memory provider must collect events.");
  check(event.requestId === "request-2026", "Event must preserve safe request ID.");

  await captureMetric({ name: "duration", value: 12, unit: "ms" });
  check(memory.metrics.length === 1, "Memory provider must collect metrics.");

  await captureException(new Error("postgresql://user:secret@db.example.test/app failed"), {
    category: "database",
    operation: "query"
  });
  check(memory.exceptions.length === 1, "Memory provider must collect exceptions.");
  check(!JSON.stringify(memory.exceptions[0]).includes("user:secret"), "Exception event must redact connection strings.");

  setObservabilityProviderForTesting({
    name: "failing",
    captureEvent: () => { throw new Error("provider failed"); },
    captureException: () => { throw new Error("provider failed"); },
    captureMetric: () => { throw new Error("provider failed"); },
    flush: () => { throw new Error("provider failed"); }
  });
  await captureEvent({ eventType: "test.provider_failure", category: "application", severity: "error" });
  check(true, "Provider failure must not break caller.");

  const noop = new NoopObservabilityProvider();
  noop.captureEvent(memory.events[0]!);
  check(noop.name === "noop", "Noop provider must be available.");
  const consoleProvider = new ConsoleObservabilityProvider();
  check(consoleProvider.name === "console", "Console provider must be available.");
  setObservabilityProviderForTesting(null);
}

function verifyEventContract() {
  const event = buildObservabilityEvent({
    eventType: securityEventTypes.unauthorizedAdminAccess,
    category: "authorization",
    severity: "warning",
    route: "/admin",
    method: "GET",
    statusCode: 307,
    actorRole: "CLIENT",
    outcome: "rejected",
    metadata: { Authorization: "Bearer abc.def", Cookie: "sid=abc" }
  }, { APP_ENV: "production", NODE_ENV: "production", VERCEL_GIT_COMMIT_SHA: "abcdef1234567890", npm_package_version: "1.2.3" });

  check(event.environment === "production", "Environment must come from server-side env.");
  check(classifyRuntimeEnvironment({ APP_ENV: "production", HEADER_ENV: "staging" }) === "production", "User headers must not classify environment.");
  check(event.release === "1.2.3+abcdef123456", "Event must include release.");
  check(Boolean(event.deduplicationKey), "Event must include deduplication key.");
  check(!JSON.stringify(event).includes("abc.def"), "Authorization metadata must be redacted.");
  check(releaseInfo({}).release.endsWith("+unknown"), "Missing release must be safe.");
}

function verifyRedaction() {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  const redacted = redactObservabilityValue({
    Authorization: "Bearer token.secret",
    Cookie: "session=abc",
    DATABASE_URL: "postgresql://user:secret@db.example.test/app",
    DIRECT_URL: "postgresql://direct:secret@db.example.test/app",
    SMTP_PASSWORD: "smtp-secret",
    OPENAI_API_KEY: "sk-test",
    email: "person@example.test",
    phone: "0532 669 20 91",
    path: "C:\\Users\\Name\\secret.pdf",
    body: "x".repeat(800),
    circular
  });
  const serialized = JSON.stringify(redacted);
  check(!serialized.includes("token.secret"), "Authorization must be redacted.");
  check(!serialized.includes("session=abc"), "Cookie must be redacted.");
  check(!serialized.includes("user:secret"), "Database URL must be redacted.");
  check(!serialized.includes("direct:secret"), "Direct URL must be redacted.");
  check(!serialized.includes("smtp-secret"), "SMTP password must be redacted.");
  check(!serialized.includes("sk-test"), "OpenAI key must be redacted.");
  check(!serialized.includes("person@example.test"), "Email must be masked.");
  check(!serialized.includes("0532 669 20 91"), "Phone must be masked.");
  check(!serialized.includes("C:\\Users"), "Absolute path must be redacted.");
  check(serialized.includes("[Circular]"), "Circular metadata must not crash.");
  check(serialized.length < 2500, "Long text must be truncated or redacted.");
}

function verifySecurityOperationWorkflowEvents() {
  const securityEvents = Object.values(securityEventTypes);
  const operationEvents = Object.values(operationEventTypes);
  const workflowEvents = Object.values(workflowEventTypes);
  check(securityEvents.includes("auth.login.failed"), "Failed login security event must exist.");
  check(securityEvents.includes("authz.ownership.violation"), "Ownership security event must exist.");
  check(securityEvents.includes("storage.path_traversal.rejected"), "Path traversal event must exist.");
  check(securityEvents.includes("rate_limit.provider_timeout"), "Rate-limit timeout event must exist.");
  check(securityEvents.includes("rate_limit.provider_auth_failed"), "Rate-limit auth failure event must exist.");
  check(securityEvents.includes("rate_limit.configuration_invalid"), "Rate-limit config event must exist.");
  check(operationEvents.includes("backup.failed"), "Backup failure event must exist.");
  check(operationEvents.includes("restore.failed"), "Restore failure event must exist.");
  check(operationEvents.includes("ai.provider.fallback"), "AI fallback event must exist.");
  check(operationEvents.includes("mail.send_failed"), "Mail failure event must exist.");
  check(operationEvents.includes("mail.recipient_blocked"), "Mail recipient guard event must exist.");
  check(workflowEvents.includes("workflow.document_download.denied"), "Workflow denied download event must exist.");
}

function verifyNoiseControl() {
  const health = buildObservabilityEvent({ eventType: "health.live.success", category: "health", severity: "info" });
  check(shouldEmitEvent(health) === false, "Successful health checks should not be noisy.");
  const critical = buildObservabilityEvent({ eventType: "anything", category: "security", severity: "critical" });
  check(shouldEmitEvent(critical) === true, "Critical events must not be sampled out.");
  const repeated = buildObservabilityEvent({ eventType: "repeated", category: "application", severity: "info", deduplicationKey: "same" });
  check(shouldEmitEvent(repeated, 1_000) === true, "First repeated event should emit.");
  check(shouldEmitEvent(repeated, 2_000) === false, "Repeated event should deduplicate in window.");
  check(observabilityStatus({ OBSERVABILITY_PROVIDER: "noop" }).configured === false, "Noop provider must not count as external monitoring.");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Observability tests failed.");
  process.exitCode = 1;
});
