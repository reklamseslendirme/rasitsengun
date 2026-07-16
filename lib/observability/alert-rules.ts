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
  high("rate_limit_login_spike", securityEventTypes.rateLimitExceeded, 8, "Repeated rate-limit denials detected.", "Inspect policy IDs and source patterns without exposing raw IP data."),
  high("rate_limit_provider_unavailable", securityEventTypes.rateLimitProviderUnavailable, 1, "Rate-limit provider is unavailable.", "Use fail-mode runbook and keep production release blocked until provider is healthy."),
  high("rate_limit_provider_timeout", securityEventTypes.rateLimitProviderTimeout, 2, "Rate-limit provider timed out.", "Inspect provider latency without logging endpoint or request keys."),
  critical("rate_limit_provider_auth_failed", securityEventTypes.rateLimitProviderAuthFailed, 1, "Rate-limit provider authentication failed.", "Keep protected writes fail-closed and rotate the server-side token."),
  high("rate_limit_provider_response_invalid", securityEventTypes.rateLimitProviderResponseInvalid, 1, "Rate-limit provider returned an invalid response.", "Keep release blocked and inspect the provider contract."),
  high("rate_limit_provider_rate_limited", securityEventTypes.rateLimitProviderRateLimited, 1, "Rate-limit provider quota was exceeded.", "Review provider quota and preserve route fail-mode behavior."),
  high("rate_limit_configuration_invalid", securityEventTypes.rateLimitConfigurationInvalid, 1, "Rate-limit provider configuration is invalid.", "Correct server-side provider configuration before release."),
  high("rate_limit_production_fail_open", securityEventTypes.rateLimitFailOpen, 1, "A rate-limit policy failed open.", "Confirm the endpoint is non-critical and restore provider health."),
  high("rate_limit_upload_abuse", securityEventTypes.rateLimitExceeded, 3, "Document upload limit exceeded repeatedly.", "Review upload abuse policy and storage safety checks."),
  high("rate_limit_ai_abuse", securityEventTypes.rateLimitExceeded, 6, "AI assistant rate-limit denials increased.", "Review AI cost controls and abuse response runbook."),
  medium("rate_limit_invalid_client_ip", securityEventTypes.rateLimitInvalidClientIp, 3, "Invalid client IP or proxy chain detected.", "Review trusted proxy configuration."),
  medium("rate_limit_export_abuse", securityEventTypes.rateLimitExceeded, 2, "Export rate-limit denials detected.", "Review admin export access and audit logs."),
  medium("rate_limit_download_denied_burst", securityEventTypes.rateLimitSuspiciousBurst, 2, "Ownership denial and rate-limit signals repeated.", "Review document access attempts and actor scope."),
  high("storage_compensation_failures", operationEventTypes.compensationCleanupFailed, 1, "Storage compensation cleanup failed.", "Inspect orphan object risk and run reconciliation."),
  critical("storage_public_access_detected", operationEventTypes.storagePublicAccessDetected, 1, "Private storage object returned public access.", "Block release and inspect bucket policy immediately."),
  critical("storage_runtime_overprivileged", operationEventTypes.storageCredentialOverprivileged, 1, "Runtime storage credential appears over-privileged.", "Rotate credential and apply least-privilege policy."),
  high("storage_provider_unavailable", operationEventTypes.storageProviderUnavailable, 2, "Storage provider is unavailable.", "Keep upload disabled and verify provider health."),
  high("storage_upload_failures", operationEventTypes.storageUploadFailed, 3, "Storage upload failures are repeating.", "Inspect MIME, provider and quota errors."),
  high("storage_delete_failures", operationEventTypes.storageDeleteFailed, 2, "Storage delete failures are repeating.", "Run storage reconciliation and inspect provider permissions."),
  high("storage_compensation_delete_failures", operationEventTypes.storageCompensationFailed, 1, "Storage compensation delete failed.", "Run orphan-object reconciliation before release."),
  medium("storage_reconciliation_orphans", operationEventTypes.orphanFileSuspected, 5, "Storage orphan objects increased.", "Review reconciliation report before cleanup."),
  medium("storage_inventory_failed", operationEventTypes.storageInventoryFailed, 1, "Storage inventory failed.", "Verify backup/restore and provider list permissions."),
  high("mail_failures", operationEventTypes.mailSendFailed, 3, "Mail provider failures are repeating.", "Switch to mock/fallback and verify SMTP provider."),
  high("smtp_provider_unavailable", operationEventTypes.mailProviderUnavailable, 1, "SMTP provider is unavailable.", "Keep release blocked and verify SMTP provider health."),
  high("mail_timeout_spike", operationEventTypes.mailTimeout, 3, "Mail timeout rate increased.", "Review SMTP provider latency and timeout policy."),
  high("mail_allowlist_blocked", operationEventTypes.mailRecipientBlocked, 1, "Mail recipient allowlist blocked a send attempt.", "Inspect source workflow without exposing recipient."),
  high("mail_header_injection", operationEventTypes.mailInvalidHeader, 1, "Mail header injection attempt rejected.", "Review request source and keep payload redacted."),
  critical("mail_production_tls_off", "mail.production_tls_off", 1, "Production SMTP TLS is disabled.", "Block release until SMTP TLS/STARTTLS is required."),
  critical("mail_production_mock_provider", "mail.production_mock_provider", 1, "Production mock/noop mail provider detected.", "Configure real SMTP before production."),
  high("mail_retry_exhausted", operationEventTypes.mailRetryExhausted, 1, "Mail retry attempts exhausted.", "Inspect IntegrationEvent and provider health."),
  medium("mail_high_volume", "mail.volume.high", 100, "Mail volume is unexpectedly high.", "Review form abuse and rate limits."),
  high("mail_auth_critical_failed", "mail.auth_critical.failed", 1, "Auth-critical mail failed.", "Do not present the auth operation as completed."),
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
