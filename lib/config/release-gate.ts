import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { evaluateProductionReadiness } from "@/lib/config/production-readiness";
import { observabilityStatus } from "@/lib/observability/providers";
import { rateLimitStatus } from "@/lib/rate-limit/provider";
import { storageRuntimeStatus } from "@/lib/storage/config";
import { buildContentSecurityPolicy } from "@/lib/security/headers";
import { getMailProviderStatus } from "@/lib/mail/config";

export type ReleaseGateStatus = "pass" | "ready_with_configuration" | "warning" | "blocked" | "deferred";

export type ReleaseGateItem = {
  area: string;
  status: ReleaseGateStatus;
  note: string;
};

export type ReleaseGateReport = {
  environment: ReturnType<typeof classifyRuntimeEnvironment>;
  overall: Exclude<ReleaseGateStatus, "deferred">;
  items: ReleaseGateItem[];
};

export function createPrivateBetaReleaseGate(env: Record<string, string | undefined> = process.env): ReleaseGateReport {
  const readiness = evaluateProductionReadiness(env);
  const environment = classifyRuntimeEnvironment(env);
  const csp = buildContentSecurityPolicy(environment);
  const observability = observabilityStatus(env);
  const rateLimit = rateLimitStatus(env);
  const storage = storageRuntimeStatus(env);
  const stagingStorageAccepted = storage.stagingAcceptancePassed && storage.provider === "S3" && storage.configured && storage.privateAccessExpected;
  const mail = getMailProviderStatus(env);
  const stagingPostgresAccepted = env.STAGING_POSTGRES_ACCEPTANCE_PASSED === "true";
  const stagingBackupRestoreAccepted = stagingPostgresAccepted && env.STAGING_POSTGRES_BACKUP_RESTORE_PASSED === "true";
  const items: ReleaseGateItem[] = [
    item(
      "Database",
      stagingPostgresAccepted ? "pass" : env.STAGING_REMOTE_MIGRATION_APPROVED === "true" ? "warning" : "blocked",
      stagingPostgresAccepted ? "Supabase staging PostgreSQL 17 kabulü gecti; production database ayri kapidir." : "Gercek staging PostgreSQL kabulü tamamlanmadan production acilmaz."
    ),
    item(
      "Migrations",
      stagingPostgresAccepted ? "pass" : env.STAGING_REMOTE_MIGRATION_APPROVED === "true" ? "warning" : "blocked",
      stagingPostgresAccepted ? "Dort migration staging'de uygulandi, ikinci deploy no-op ve drift sifirlandi." : "Disposable kabul gecti; gercek staging deploy onayi bekliyor."
    ),
    item("Production database", "blocked", "Production PostgreSQL kimligi, backup/PITR ve migration onayi ayri kabul gerektirir."),
    item(
      "Storage",
      stagingStorageAccepted ? "pass" : storage.disposableAcceptancePassed ? "ready_with_configuration" : env.STORAGE_PROVIDER && env.STORAGE_PROVIDER !== "LOCAL" ? "warning" : "blocked",
      stagingStorageAccepted
        ? "Cloudflare R2 EU staging private bucket acceptance passed with object operations, compensation, reconciliation and least-privilege checks."
        : storage.disposableAcceptancePassed
        ? "Disposable MinIO private bucket acceptance passed; real staging bucket verification is pending."
        : "Production requires a verified private S3/R2 bucket and download policy."
    ),
    item("Production storage", "blocked", "Production bucket identity, separate credentials and private-access acceptance are pending."),
    item("Storage lifecycle/versioning", "blocked", "Production retention, versioning, lifecycle and deletion policy approval are pending."),
    item("Storage backup/export", "blocked", "Production object backup/export and restore rehearsal are pending."),
    item(
      "Mail",
      mail.disposableAcceptancePassed ? "ready_with_configuration" : env.MAIL_PROVIDER && env.MAIL_PROVIDER !== "MOCK" ? "warning" : "blocked",
      mail.disposableAcceptancePassed
        ? "Disposable Mailpit SMTP kabulü gecti; gercek staging SMTP, allowlist, TLS, SPF/DKIM/DMARC ve delivery/bounce gorunurlugu bekliyor."
        : "SMTP staging allowlist, TLS ve domain kayitlari bekliyor."
    ),
    item("Auth", readiness.issues.some((issue) => issue.code === "default_auth_secret") ? "blocked" : "pass", "Cookie/JWT/RBAC temel kontrolleri mevcut; production secret ayrimi gerekir."),
    item("Security headers", csp.includes("object-src 'none'") ? "pass" : "blocked", "Merkezi header ve CSP minimumlari hazir."),
    item("CSP", csp.includes("base-uri 'self'") && csp.includes("frame-ancestors 'none'") ? "warning" : "blocked", "Style inline istisnasi Next/Tailwind uyumu icin teknik borc olarak kayitli."),
    item("Robots/indexing", "pass", "Preview/staging noindex; admin/panel/API noindex."),
    item("Error handling", "warning", "Genel hata yanitlari sade; kapsamli provider observability bekliyor."),
    item("Logging/redaction", "pass", "Secret, URL credential, e-posta ve telefon redaksiyon helper'i hazir."),
    item("Health", "pass", "Liveness ve redakte readiness endpointleri hazir."),
    item(
      "Backup/restore",
      stagingBackupRestoreAccepted ? "pass" : "warning",
      stagingBackupRestoreAccepted
        ? "Staging pre/post dump, checksum ve disposable PG17 restore kabulü gecti."
        : "Local ve disposable restore kabul gecti; gercek staging dump/restore kaniti bekliyor."
    ),
    item("Production backup/PITR", "blocked", "Production backup retention, encryption, PITR ve restore provasi ayrica tamamlanmali."),
    item("Monitoring", observability.configured ? "ready_with_configuration" : "ready_with_configuration", "Provider-neutral observability ve alarm kurallari hazir; external provider ve alert delivery production oncesi secilmeli."),
    item(
      "Rate limiting",
      rateLimit.configured && rateLimit.distributed && rateLimit.distributedAcceptancePassed ? "pass" : "ready_with_configuration",
      rateLimit.configured && rateLimit.distributed && rateLimit.distributedAcceptancePassed
        ? "Distributed rate-limit provider configuration and real staging acceptance are complete."
        : rateLimit.effectiveProvider === "upstash" && rateLimit.configured
        ? "Upstash provider implementation is configured; real staging distributed acceptance is pending."
        : "Provider-neutral rate-limit infrastructure is ready; Upstash configuration and real staging acceptance are pending."
    ),
    item("Production rate limiting", "blocked", "Production Upstash credentials, quota and remote acceptance are separate blockers."),
    item("KVKK", "blocked", "Aydinlatma, saklama/imha ve alt isleyen hukukcu onayi bekliyor."),
    item("AI", env.AI_PROVIDER && env.AI_PROVIDER !== "mock" ? "warning" : "warning", "Grounded akış mevcut; production provider ve kalite kabulü bekliyor."),
    item("Mobile/browser acceptance", "warning", "Manuel cihaz matrisi hazirlanmali ve staging'de uygulanmali."),
    item("Domain/DNS", "blocked", "DNS, www/redirect ve HTTPS canonical son karari bekliyor."),
    item("SaaS", "deferred", "Coklu ofis/multi-tenant bu release kapsami disinda.")
  ];

  return {
    environment,
    overall: items.some((entry) => entry.status === "blocked") ? "blocked" : items.some((entry) => entry.status === "warning" || entry.status === "ready_with_configuration") ? "warning" : "pass",
    items
  };
}

function item(area: string, status: ReleaseGateStatus, note: string): ReleaseGateItem {
  return { area, status, note };
}
