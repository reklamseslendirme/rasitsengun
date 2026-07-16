import assert from "node:assert/strict";
import { alertRules, evaluateAlertRules } from "../lib/observability/alert-rules";
import { operationEventTypes, securityEventTypes } from "../lib/observability/events";
import { buildObservabilityEvent } from "../lib/observability/reporter";
import { createPrivateBetaReleaseGate } from "../lib/config/release-gate";
import { createReadinessSummary } from "../lib/operations/readiness-summary";

let assertions = 0;
function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

function main() {
  const now = new Date("2026-07-15T12:00:00Z");
  const events = [
    event(operationEventTypes.backupFailed, "backup", "critical", now),
    event(operationEventTypes.restoreFailed, "restore", "critical", now),
    event(operationEventTypes.aiProviderTimeout, "ai", "warning", now),
    event(operationEventTypes.aiProviderTimeout, "ai", "warning", now),
    event(operationEventTypes.aiProviderTimeout, "ai", "warning", now),
    event(securityEventTypes.loginRateLimited, "authentication", "warning", now),
    event(securityEventTypes.ownershipViolation, "authorization", "warning", now),
    event(securityEventTypes.ownershipViolation, "authorization", "warning", now),
    event(securityEventTypes.ownershipViolation, "authorization", "warning", now),
    event(operationEventTypes.mailProviderUnavailable, "mail", "error", now),
    event(operationEventTypes.mailRecipientBlocked, "mail", "warning", now),
    event(operationEventTypes.mailInvalidHeader, "mail", "warning", now),
    event(operationEventTypes.mailRetryExhausted, "mail", "error", now)
    ,event(securityEventTypes.rateLimitProviderTimeout, "security", "error", now)
    ,event(securityEventTypes.rateLimitProviderTimeout, "security", "error", now)
    ,event(securityEventTypes.rateLimitProviderAuthFailed, "security", "critical", now)
    ,event(securityEventTypes.rateLimitConfigurationInvalid, "security", "error", now)
  ];

  const evaluations = evaluateAlertRules(events, alertRules, now);
  check(alertRules.length >= 18, "Alert rule set must cover core critical/high/medium cases.");
  check(evaluations.some((item) => item.ruleId === "backup_verification_failed" && item.triggered), "Backup failure must trigger critical alert.");
  check(evaluations.some((item) => item.ruleId === "restore_rehearsal_failed" && item.triggered), "Restore failure must trigger critical alert.");
  check(evaluations.some((item) => item.ruleId === "ownership_violations" && item.triggered), "Ownership threshold must trigger.");
  check(evaluations.some((item) => item.ruleId === "ai_provider_timeouts" && item.triggered), "AI timeout threshold must trigger.");
  check(evaluations.some((item) => item.ruleId === "smtp_provider_unavailable" && item.triggered), "SMTP unavailable must trigger.");
  check(evaluations.some((item) => item.ruleId === "mail_allowlist_blocked" && item.triggered), "Mail allowlist block must trigger.");
  check(evaluations.some((item) => item.ruleId === "mail_header_injection" && item.triggered), "Mail header injection must trigger.");
  check(evaluations.some((item) => item.ruleId === "mail_retry_exhausted" && item.triggered), "Mail retry exhaustion must trigger.");
  check(evaluations.some((item) => item.ruleId === "rate_limit_provider_timeout" && item.triggered), "Rate-limit provider timeout must trigger.");
  check(evaluations.some((item) => item.ruleId === "rate_limit_provider_auth_failed" && item.triggered), "Rate-limit provider auth failure must trigger.");
  check(evaluations.some((item) => item.ruleId === "rate_limit_configuration_invalid" && item.triggered), "Rate-limit invalid configuration must trigger.");
  check(evaluations.some((item) => item.ruleId === "login_rate_limit_spike" && !item.triggered), "Below-threshold login rate limits must not alert.");
  check(evaluations.every((item) => item.runbook.includes("docs/37")), "Alerts must point to incident runbook.");

  const ready = createReadinessSummary({ DATABASE_URL: "postgresql://user:secret@db.example.test/app", OBSERVABILITY_DSN: "https://secret@example.test/1" });
  const readyText = JSON.stringify(ready);
  check(!readyText.includes("secret"), "Readiness must not expose observability DSN or database secret.");
  check(readyText.includes("alertRulesLoaded"), "Readiness must expose aggregate alert rule count.");

  const gate = createPrivateBetaReleaseGate({});
  const monitoring = gate.items.find((item) => item.area === "Monitoring");
  check(monitoring?.status !== "pass", "Release gate must not pass monitoring without external provider.");
  check(monitoring?.status === "ready_with_configuration", "Monitoring should be ready with configuration, not fully complete.");

  console.log(`Observability alert tests passed (${assertions} checks).`);
}

function event(eventType: string, category: Parameters<typeof buildObservabilityEvent>[0]["category"], severity: Parameters<typeof buildObservabilityEvent>[0]["severity"], now: Date) {
  return {
    ...buildObservabilityEvent({ eventType, category, severity }),
    timestamp: now.toISOString()
  };
}

main();
