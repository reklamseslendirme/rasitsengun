import type { AlertEvaluation, AlertRule, ObservabilityEvent } from "@/lib/observability/types";
import { operationEventTypes, securityEventTypes } from "@/lib/observability/events";

export const alertRules: AlertRule[] = [
  critical("database_readiness_failed", operationEventTypes.migrationReadinessMissing, 1, "Database or migration readiness is blocked.", "Stop release and run staging database runbook."),
  critical("migration_failed_or_drift", "migration.failed_or_drift", 1, "Migration drift or failed migration detected.", "Stop rollout and use pre-migration backup/rollback runbook."),
  critical("backup_verification_failed", operationEventTypes.backupFailed, 1, "Backup verification failed.", "Create a fresh verified backup before any release."),
  critical("restore_rehearsal_failed", operationEventTypes.restoreFailed, 1, "Restore rehearsal failed.", "Do not release until restore rehearsal passes."),
  critical("storage_root_escape", securityEventTypes.pathTraversalRejected, 1, "Storage root escape or traversal attempt detected.", "Inspect storage paths and keep upload disabled if repeated."),
  critical("production_default_secret", securityEventTypes.productionDefaultSecret, 1, "Production default secret detected.", "Rotate AUTH_SECRET and invalidate sessions."),
  critical("production_presentation_mode", securityEventTypes.productionPresentationMode, 1, "Presentation mode attempted in production.", "Disable presentation mode and inspect environment."),
  critical("ownership_violations", securityEventTypes.ownershipViolation, 3, "Multiple ownership violations detected.", "Review authorization logs and affected account scope."),
  high("login_rate_limit_spike", securityEventTypes.loginRateLimited, 5, "Repeated login rate limits.", "Review source IP patterns and consider temporary blocking."),
  high("storage_compensation_failures", operationEventTypes.compensationCleanupFailed, 1, "Storage compensation cleanup failed.", "Inspect orphan object risk and run reconciliation."),
  high("mail_failures", "mail.provider.failed", 3, "Mail provider failures are repeating.", "Switch to mock/fallback and verify SMTP provider."),
  high("audit_write_failed", operationEventTypes.auditWriteFailed, 1, "Audit write failed.", "Inspect DB health and preserve operation evidence."),
  high("health_degraded", operationEventTypes.healthDegraded, 2, "Health checks are degraded.", "Open system health and follow incident runbook."),
  medium("ai_provider_timeouts", operationEventTypes.aiProviderTimeout, 3, "AI provider timeouts increased.", "Keep fallback enabled and inspect provider limits."),
  medium("no_sources_fallback_spike", operationEventTypes.noSourcesFallback, 5, "NO_SOURCES fallback increased.", "Review RAG corpus and indexing freshness."),
  medium("public_form_attack", securityEventTypes.repeatedFormSubmission, 5, "Repeated form submissions detected.", "Review public form rate limits."),
  medium("repeated_403", "security.forbidden.repeated", 10, "Repeated forbidden responses.", "Review route and actor role patterns."),
  medium("staging_acceptance_missing", "release.staging_acceptance.missing", 1, "Staging acceptance is incomplete.", "Run staging acceptance before production.")
];

export function evaluateAlertRules(events: ObservabilityEvent[], rules: AlertRule[] = alertRules, now = new Date()): AlertEvaluation[] {
  const nowMs = now.getTime();
  return rules.map((rule) => {
    const count = events.filter((event) =>
      event.eventType === rule.eventType &&
      nowMs - new Date(event.timestamp).getTime() <= rule.windowMs
    ).length;
    return {
      ruleId: rule.id,
      triggered: count >= rule.threshold,
      severity: rule.severity,
      count,
      threshold: rule.threshold,
      description: rule.description,
      action: rule.action,
      runbook: rule.runbook
    };
  });
}

function critical(id: string, eventType: string, threshold: number, description: string, action: string): AlertRule {
  return rule(id, eventType, threshold, "critical", description, action);
}

function high(id: string, eventType: string, threshold: number, description: string, action: string): AlertRule {
  return rule(id, eventType, threshold, "high", description, action);
}

function medium(id: string, eventType: string, threshold: number, description: string, action: string): AlertRule {
  return rule(id, eventType, threshold, "medium", description, action);
}

function rule(id: string, eventType: string, threshold: number, severity: AlertRule["severity"], description: string, action: string): AlertRule {
  return {
    id,
    eventType,
    threshold,
    windowMs: 15 * 60_000,
    severity,
    description,
    action,
    runbook: "docs/37-monitoring-ve-incident-response.md"
  };
}
