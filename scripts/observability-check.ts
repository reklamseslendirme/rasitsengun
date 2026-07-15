import { alertRules, evaluateAlertRules } from "../lib/observability/alert-rules";
import { operationEventTypes } from "../lib/observability/events";
import { buildObservabilityEvent } from "../lib/observability/reporter";
import { observabilityStatus } from "../lib/observability/providers";

const env = process.env;
const events = [
  ...(env.STAGING_REMOTE_MIGRATION_APPROVED === "true"
    ? []
    : [buildObservabilityEvent({
        eventType: operationEventTypes.migrationReadinessMissing,
        category: "release",
        severity: "critical",
        outcome: "blocked",
        metadata: { reason: "staging_remote_migration_not_approved" }
      })]),
  ...((env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase() === "LOCAL"
    ? [buildObservabilityEvent({
        eventType: operationEventTypes.storageProviderNotConfigured,
        category: "storage",
        severity: "warning",
        outcome: "blocked",
        metadata: { provider: "LOCAL" }
      })]
    : []),
  ...((env.MAIL_PROVIDER ?? "MOCK").toUpperCase() === "MOCK"
    ? [buildObservabilityEvent({
        eventType: operationEventTypes.mailProviderNotConfigured,
        category: "mail",
        severity: "warning",
        outcome: "blocked",
        metadata: { provider: "MOCK" }
      })]
    : [])
];

const status = observabilityStatus(env);
const evaluations = evaluateAlertRules(events).filter((item) => item.triggered);

console.log("Observability dry-run");
console.log("=====================");
console.log(`Provider: ${status.effectiveProvider}`);
console.log(`Configured: ${status.configured}`);
console.log(`External delivery: ${status.externalDelivery}`);
console.log(`Alert rules loaded: ${alertRules.length}`);
console.log(`Synthetic config events: ${events.length}`);
console.log(`Triggered alerts: ${evaluations.length}`);
for (const evaluation of evaluations) {
  console.log(`- ${evaluation.severity.toUpperCase()} ${evaluation.ruleId}: ${evaluation.action}`);
}
