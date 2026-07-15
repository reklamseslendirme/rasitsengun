export const securityEventTypes = {
  loginFailed: "auth.login.failed",
  loginRateLimited: "auth.login.rate_limited",
  unauthorizedAdminAccess: "authz.admin.unauthorized",
  ownershipViolation: "authz.ownership.violation",
  documentDownloadDenied: "document.download.denied",
  invalidRedirect: "security.redirect.invalid",
  invalidStoragePath: "storage.path.invalid",
  pathTraversalRejected: "storage.path_traversal.rejected",
  invalidMimeRejected: "storage.mime.rejected",
  oversizedFileRejected: "storage.file_size.rejected",
  productionPresentationMode: "security.presentation.production_attempt",
  productionDefaultSecret: "security.default_secret.production",
  unauthorizedExport: "export.unauthorized",
  superAdminMutationRejected: "authz.super_admin_mutation.rejected",
  repeatedFormSubmission: "forms.repeated_submission",
  trustedOriginInvalid: "security.trusted_origin.invalid"
} as const;

export const operationEventTypes = {
  backupStarted: "backup.started",
  backupSucceeded: "backup.succeeded",
  backupFailed: "backup.failed",
  restoreStarted: "restore.started",
  restoreSucceeded: "restore.succeeded",
  restoreFailed: "restore.failed",
  storageReconciliationIssue: "storage.reconciliation.issue",
  orphanFileSuspected: "storage.orphan.suspected",
  compensationCleanupFailed: "storage.compensation.failed",
  auditWriteFailed: "audit.write.failed",
  migrationReadinessMissing: "migration.readiness.missing",
  healthDegraded: "health.degraded",
  mailProviderNotConfigured: "mail.provider.not_configured",
  storageProviderNotConfigured: "storage.provider.not_configured",
  aiProviderFallback: "ai.provider.fallback",
  aiProviderTimeout: "ai.provider.timeout",
  noSourcesFallback: "ai.no_sources.fallback",
  releasePreflightFailed: "release.preflight.failed"
} as const;

export const workflowEventTypes = {
  leadCreated: "workflow.lead.created",
  leadConversionSucceeded: "workflow.lead_conversion.succeeded",
  leadConversionFailed: "workflow.lead_conversion.failed",
  clientCreated: "workflow.client.created",
  caseCreated: "workflow.case.created",
  documentUploadSucceeded: "workflow.document_upload.succeeded",
  documentUploadFailed: "workflow.document_upload.failed",
  documentDownloadDenied: "workflow.document_download.denied",
  appointmentCreated: "workflow.appointment.created",
  appointmentConflictRejected: "workflow.appointment.conflict_rejected",
  taskStatusChanged: "workflow.task.status_changed",
  hearingStatusChanged: "workflow.hearing.status_changed",
  notificationCreateFailed: "workflow.notification.failed",
  transactionRollback: "workflow.transaction.rollback"
} as const;
