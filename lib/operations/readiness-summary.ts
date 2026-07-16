import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { evaluateProductionReadiness, inspectPostgresMigrationPreflight } from "@/lib/config/production-readiness";
import { alertRules } from "@/lib/observability/alert-rules";
import { observabilityStatus } from "@/lib/observability/providers";
import { releaseInfo } from "@/lib/observability/release";
import { rateLimitStatus } from "@/lib/rate-limit/provider";
import { storageRuntimeStatus } from "@/lib/storage/config";
import { getMailProviderStatus } from "@/lib/mail/config";

export function createReadinessSummary(env: Record<string, string | undefined> = process.env) {
  const productionReadiness = evaluateProductionReadiness(env);
  const observability = observabilityStatus(env);
  const rateLimit = rateLimitStatus(env);
  const storage = storageRuntimeStatus(env);
  const mail = getMailProviderStatus(env);
  const release = releaseInfo(env);
  const migration = inspectPostgresMigrationPreflight({
    databaseUrl: env.DATABASE_URL,
    directUrl: env.DIRECT_URL,
    migrations: ["20260621100000_init", "20260713010000_legal_knowledge_center", "20260713020000_knowledge_document_chunking", "20260714010000_pgvector_semantic_shadow_storage"]
  });
  const stagingPostgresAcceptance = env.STAGING_POSTGRES_ACCEPTANCE_PASSED === "true";
  const stagingBackupRestoreAcceptance = stagingPostgresAcceptance && env.STAGING_POSTGRES_BACKUP_RESTORE_PASSED === "true";

  return {
    status: productionReadiness.ok && migration.ok ? "healthy" : "warning",
    environment: classifyRuntimeEnvironment(env),
    app: {
      version: process.env.npm_package_version ?? "0.1.0",
      commit: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? env.GIT_COMMIT?.slice(0, 12) ?? "local"
    },
    checks: {
      databaseConfigured: Boolean(env.DATABASE_URL?.trim()),
      storageConfigured: storageConfigured(env),
      storageProvider: storage.provider,
      storagePrivateAccessExpected: storage.privateAccessExpected,
      storageDeleteCapabilityExpected: storage.deleteCapabilityExpected,
      storageReconciliationCapabilityExpected: storage.reconciliationCapabilityExpected,
      storageDisposableAcceptance: storage.disposableAcceptancePassed,
      stagingStorageAcceptance: storage.stagingAcceptancePassed,
      mailConfigured: mailConfigured(env),
      mailProvider: mail.effectiveProvider,
      mailTlsRequired: mail.mailTlsRequired,
      mailRecipientGuard: mail.recipientGuard,
      mailDisposableAcceptance: mail.disposableAcceptancePassed,
      presentationMode: env.PRESENTATION_MODE === "true",
      migrationReadiness: stagingPostgresAcceptance ? "accepted_staging" : migration.ok ? "ready_for_preflight" : "blocked",
      stagingPostgresAcceptance,
      stagingBackupRestoreAcceptance,
      productionReadiness: productionReadiness.ok ? "pass" : "blocked",
      observabilityConfigured: observability.configured,
      observabilityProvider: observability.effectiveProvider,
      rateLimitConfigured: rateLimit.configured,
      rateLimitProvider: rateLimit.effectiveProvider,
      distributedRateLimit: rateLimit.distributed,
      rateLimitDryRun: rateLimit.dryRun,
      rateLimitDistributedAcceptance: rateLimit.distributedAcceptancePassed,
      alertRulesLoaded: alertRules.length,
      releaseKnown: !release.release.endsWith("+unknown")
    },
    issueCodes: productionReadiness.issues.map((issue) => issue.code)
  };
}

function storageConfigured(env: Record<string, string | undefined>) {
  const provider = (env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase();
  if (provider === "LOCAL") return true;
  return ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].every((key) => Boolean(env[key]?.trim()));
}

function mailConfigured(env: Record<string, string | undefined>) {
  const provider = (env.MAIL_PROVIDER ?? "MOCK").toUpperCase();
  if (provider === "MOCK") return false;
  return ["SMTP_HOST", "SMTP_PORT", "MAIL_FROM_ADDRESS"].every((key) => Boolean(env[key]?.trim()));
}
