import { access, statfs } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { findLatestCompleteBackup } from "@/lib/operations/backup";
import { defaultOperationPaths } from "@/lib/operations/local-safety";
import { readLastRestoreRehearsal } from "@/lib/operations/restore";
import { reconcileLocalStorage } from "@/lib/operations/storage-reconciliation";
import { createStoragePathRepairPlan, readStoragePathRepairState } from "@/lib/operations/storage-path-repair";
import { createMissingDocumentsRemediationPlan, defaultMissingDocumentSearchRoots, loadMissingDocumentRecords, readMissingDocumentRemediationState } from "@/lib/operations/missing-documents-remediation";
import { getRetrievalFeatureMode } from "@/lib/ai/retrieval-mode";
import { alertRules } from "@/lib/observability/alert-rules";
import { observabilityStatus } from "@/lib/observability/providers";
import { releaseInfo } from "@/lib/observability/release";
import { rateLimitStatus } from "@/lib/rate-limit/provider";
import { rateLimitPolicies } from "@/lib/rate-limit/policies";
import { storageRuntimeStatus } from "@/lib/storage/config";

export type HealthStatus = "healthy" | "warning" | "critical" | "not_configured" | "not_checked";
export type SystemHealthResult = {
  id: string;
  title: string;
  status: HealthStatus;
  description: string;
  checkedAt: string;
  metric?: Record<string, string | number | boolean | null>;
  remediationCode?: string;
};

export async function collectSystemHealth(input: {
  database: PrismaClient;
  paths?: ReturnType<typeof defaultOperationPaths>;
  env?: NodeJS.ProcessEnv;
  mailStatus?: { requestedProvider: string; effectiveProvider: string; smtpConfigured: boolean; smtpAuthConfigured?: boolean; mailTlsRequired?: boolean; recipientGuard?: string; disposableAcceptancePassed?: boolean };
  aiStatus?: { provider: string; enabled: boolean; credentialConfigured: boolean };
  now?: Date;
}) {
  const checkedAt = (input.now ?? new Date()).toISOString();
  const paths = input.paths ?? defaultOperationPaths();
  const env = input.env ?? process.env;
  const checks = await Promise.all([
    isolated("database", "Veritabanı", checkedAt, async () => {
      const startedAt = Date.now();
      await input.database.user.count();
      const rows = await input.database.$queryRawUnsafe<Array<Record<string, string>>>("PRAGMA integrity_check");
      const integrity = Object.values(rows[0] ?? {})[0] ?? "unknown";
      if (integrity !== "ok") return critical("SQLite bütünlük kontrolü başarısız.", "database_integrity_failed");
      return healthy("SQLite erişilebilir ve bütünlük kontrolü başarılı.", { latencyMs: Date.now() - startedAt });
    }),
    isolated("local_storage", "Local storage", checkedAt, async () => {
      const status = storageRuntimeStatus(env);
      if ((env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase() !== "LOCAL") {
        const stagingStorageAccepted = status.stagingAcceptancePassed && status.provider === "S3" && status.configured && status.privateAccessExpected;
        return stagingStorageAccepted
          ? healthy("Cloudflare R2 EU staging private storage kabulü başarılı.", {
              provider: status.provider,
              privateAccessExpected: status.privateAccessExpected,
              deleteCapabilityExpected: status.deleteCapabilityExpected,
              reconciliationCapabilityExpected: status.reconciliationCapabilityExpected,
              stagingAcceptancePassed: stagingStorageAccepted
            })
          : status.disposableAcceptancePassed
          ? warning("S3-compatible storage aktif; disposable MinIO kabulü geçilmiş, gerçek staging bucket bekliyor.", "verify_staging_private_bucket", {
              provider: status.provider,
              privateAccessExpected: status.privateAccessExpected,
              deleteCapabilityExpected: status.deleteCapabilityExpected,
              reconciliationCapabilityExpected: status.reconciliationCapabilityExpected,
              disposableAcceptancePassed: status.disposableAcceptancePassed,
              stagingAcceptancePassed: status.stagingAcceptancePassed
            })
          : notConfigured("Local storage aktif değil; S3-compatible provider için staging/private bucket kabulü beklenir.", {
              provider: status.provider,
              configured: status.configured,
              privateAccessExpected: status.privateAccessExpected
            });
      }
      await access(paths.storageRoot);
      return healthy("Local storage okunabilir.");
    }),
    isolated("backup", "Son backup", checkedAt, async () => {
      const latest = await findLatestCompleteBackup(paths.backupRoot);
      if (!latest) return warning("Doğrulanmış local backup bulunmuyor.", "create_local_backup");
      return healthy("Tamamlanmış local backup manifesti bulundu.", {
        createdAt: latest.manifest.createdAt,
        storageFileCount: latest.manifest.storageFileCount,
        totalBytes: latest.manifest.databaseSize + latest.manifest.storageTotalBytes
      });
    }),
    isolated("restore_rehearsal", "Restore rehearsal", checkedAt, async () => {
      const state = await readLastRestoreRehearsal(paths.operationStateRoot);
      if (!state) return warning("Başarılı restore provası kaydı bulunmuyor.", "run_restore_rehearsal");
      if (state.status !== "success") return critical("Son restore provası başarısız.", "inspect_restore_rehearsal");
      return healthy("Son restore provası başarılı.", { completedAt: String(state.completedAt ?? "unknown") });
    }),
    isolated("storage_reconciliation", "Storage tutarlılığı", checkedAt, async () => {
      if ((env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase() !== "LOCAL") return notConfigured("Reconciliation yalnız local storage için çalışır.");
      const documents = await input.database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
      const report = await reconcileLocalStorage({ storageRoot: paths.storageRoot, documents });
      if (report.counts.unsafe_metadata_path || report.counts.unsafe_physical_path) {
        return critical("Storage yol güvenliği sorunu raporlandı.", "inspect_storage_paths", { issueCount: report.issueCount });
      }
      if (report.issueCount) return warning("Storage metadata ve fiziksel dosyalar arasında fark var.", "run_storage_reconciliation", { issueCount: report.issueCount });
      return healthy("Storage metadata ve fiziksel dosya sayımı tutarlı.", { metadataCount: report.metadataCount, physicalFileCount: report.physicalFileCount });
    }),
    isolated("storage_path_repair", "Belge path onarım planı", checkedAt, async () => {
      if ((env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase() !== "LOCAL") return notConfigured("Path onarım planı yalnız local storage için çalışır.");
      const documents = await input.database.document.findMany({ select: { id: true, fileUrl: true, mimeType: true, size: true, isActive: true } });
      const [plan, lastPlan, lastRehearsal] = await Promise.all([
        createStoragePathRepairPlan({ storageRoot: paths.storageRoot, documents }),
        readStoragePathRepairState(paths.operationStateRoot, "last-storage-path-repair-plan.json"),
        readStoragePathRepairState(paths.operationStateRoot, "last-storage-path-repair-rehearsal.json")
      ]);
      const metric = {
        healthy: plan.summary.healthy,
        problematic: plan.summary.problematic,
        manualReview: plan.summary.manualReview,
        physicalMissing: plan.summary.physicalMissing,
        applicableUpdates: plan.summary.applicableUpdates,
        lastPlanStatus: lastPlan ? "available" : "not_run",
        lastRehearsalStatus: String(lastRehearsal?.status ?? "not_run"),
        activeApplyPerformed: false
      };
      if (plan.summary.rootEscapeRisk || plan.summary.unrepairable) return critical("Reddedilen veya root kaçış riski taşıyan belge path kaydı var.", "review_document_paths", metric);
      if (plan.summary.problematic) return warning("Belge path kayıtlarında manuel inceleme veya eksik fiziksel dosya var.", "review_document_paths", metric);
      return healthy("Belge path kayıtları fiziksel local storage ile uyumlu.", metric);
    }),
    isolated("missing_documents_remediation", "Eksik belge remediation", checkedAt, async () => {
      if ((env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase() !== "LOCAL") return notConfigured("Eksik belge remediation yalnız local storage için çalışır.");
      const latest = await findLatestCompleteBackup(paths.backupRoot);
      const documents = await loadMissingDocumentRecords(input.database);
      const searchRoots = await defaultMissingDocumentSearchRoots({ storageRoot: paths.storageRoot, backupDir: latest?.backupDir });
      const [plan, lastRehearsal, lastApply] = await Promise.all([
        createMissingDocumentsRemediationPlan({ storageRoot: paths.storageRoot, documents, searchRoots }),
        readMissingDocumentRemediationState(paths.operationStateRoot, "last-missing-documents-rehearsal.json"),
        readMissingDocumentRemediationState(paths.operationStateRoot, "last-missing-documents-apply.json")
      ]);
      const metric = {
        recoverableExact: plan.summary.recoverableExact,
        recoverableCandidate: plan.summary.recoverableCandidate,
        demoStaleRecord: plan.summary.demoStaleRecord,
        manualFileRequired: plan.summary.manualFileRequired + plan.summary.businessRecordMissingFile,
        unresolved: plan.summary.unresolved,
        lastRehearsalStatus: String(lastRehearsal?.status ?? "not_run"),
        lastApplyStatus: String(lastApply?.status ?? "not_run"),
        activeCleanupCount: typeof lastApply?.removedDemoMetadata === "number" ? lastApply.removedDemoMetadata : 0,
        activeApplyPerformed: Boolean(lastApply?.activeApplyPerformed)
      };
      if (plan.summary.unresolved) return warning("Bazı eksik belge kayıtları çözümlenemedi; manuel inceleme gerekir.", "review_missing_documents", metric);
      if (plan.summary.missingDocuments) return warning("Eksik fiziksel belge kayıtları için remediation planı hazır.", "review_missing_documents", metric);
      return healthy("Eksik fiziksel belge metadata kaydı bulunmadı.", metric);
    }),
    isolated("audit", "Audit görünürlüğü", checkedAt, async () => {
      const since = new Date((input.now ?? new Date()).getTime() - 24 * 60 * 60 * 1000);
      const [last, count24h, compensationFailures] = await Promise.all([
        input.database.auditLog.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
        input.database.auditLog.count({ where: { createdAt: { gte: since } } }),
        input.database.auditLog.count({ where: { action: { in: ["document.upload.compensation.failed", "client.document.upload.compensation.failed"] } } })
      ]);
      if (compensationFailures) return warning("Storage cleanup başarısızlığı audit kayıtları mevcut.", "inspect_compensation_audit", { count24h, compensationFailures, lastAuditAt: last?.createdAt.toISOString() ?? null });
      if (!last) return warning("Audit kaydı bulunmuyor.", "inspect_audit_pipeline", { count24h: 0, compensationFailures: 0 });
      return healthy("Audit kayıtları sorgulanabiliyor.", { count24h, compensationFailures: 0, lastAuditAt: last.createdAt.toISOString() });
    }),
    isolated("providers", "Provider yapılandırması", checkedAt, async () => {
      const storage = (env.STORAGE_PROVIDER ?? "LOCAL").toUpperCase();
      const storageConfigured = storage === "LOCAL" || ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].every((key) => Boolean(env[key]?.trim()));
      const requestedMail = input.mailStatus?.requestedProvider ?? "MOCK";
      const mail = input.mailStatus?.effectiveProvider ?? "MOCK";
      const ai = input.aiStatus?.provider ?? "mock";
      const missingConfiguration =
        !storageConfigured ||
        (requestedMail === "SMTP" && !input.mailStatus?.smtpConfigured) ||
        (ai.toLowerCase() === "openai" && input.aiStatus?.enabled && !input.aiStatus.credentialConfigured);
      if (missingConfiguration) {
        return warning("İstenen provider için eksik server-side yapılandırma var.", "configure_provider", { storage, mail, ai });
      }
      if (storage === "LOCAL" && mail === "MOCK" && ai.toLowerCase() === "mock") {
        return notConfigured("Local/mock provider modu aktif; production provider testi yapılmadı.", { storage, mail, ai });
      }
      return healthy("Provider ayarları secret göstermeden okunabildi.", { storage, mail, ai, aiCredentialConfigured: input.aiStatus?.credentialConfigured ?? false });
    }),
    isolated("mail", "E-posta altyapısı", checkedAt, async () => {
      const requestedMail = input.mailStatus?.requestedProvider ?? "MOCK";
      const effectiveMail = input.mailStatus?.effectiveProvider ?? "MOCK";
      const metric = {
        requestedProvider: requestedMail,
        effectiveProvider: effectiveMail,
        smtpConfigured: Boolean(input.mailStatus?.smtpConfigured),
        smtpAuthConfigured: Boolean(input.mailStatus?.smtpAuthConfigured),
        tlsRequired: Boolean(input.mailStatus?.mailTlsRequired),
        recipientGuard: String(input.mailStatus?.recipientGuard ?? "not_required"),
        disposableAcceptancePassed: Boolean(input.mailStatus?.disposableAcceptancePassed),
        stagingSmtpPending: true,
        dnsAuthenticationPending: true,
        deliveryVisibilityPending: true
      };
      if (effectiveMail === "MOCK") return warning("Mock mail modu aktif; gerçek staging SMTP henüz doğrulanmadı.", "configure_staging_smtp", metric);
      if (metric.recipientGuard === "missing" || metric.recipientGuard === "wildcard_rejected") {
        return critical("SMTP açık fakat güvenli recipient allowlist politikası geçerli değil.", "configure_mail_recipient_allowlist", metric);
      }
      if (!metric.tlsRequired && ["production", "staging"].includes((env.APP_ENV ?? "").toLowerCase())) {
        return critical("Production/staging SMTP için TLS/STARTTLS zorunlu olmalı.", "require_smtp_tls", metric);
      }
      return metric.disposableAcceptancePassed
        ? warning("Disposable Mailpit kabulü geçildi; gerçek staging SMTP, SPF/DKIM/DMARC ve delivery görünürlüğü bekliyor.", "verify_real_staging_smtp", metric)
        : warning("SMTP yapılandırması var; disposable Mailpit kabulü ve gerçek staging doğrulaması bekliyor.", "run_mailpit_acceptance", metric);
    }),
    isolated("presentation", "Presentation mode", checkedAt, async () => {
      const requested = env.PRESENTATION_MODE?.trim().toLowerCase() === "true";
      return requested
        ? warning("Yerel presentation mode istendi; kritik yazmalar salt okunur korunmalıdır.", "disable_presentation_for_operations", { enabled: true })
        : healthy("Presentation mode kapalı.", { enabled: false });
    }),
    isolated("observability", "Gözlemlenebilirlik", checkedAt, async () => {
      const status = observabilityStatus(env);
      const release = releaseInfo(env);
      const metric = {
        provider: status.effectiveProvider,
        configured: status.configured,
        externalDelivery: status.externalDelivery,
        alertRules: alertRules.length,
        releaseKnown: !release.release.endsWith("+unknown"),
        dryRunAvailable: true
      };
      if (!status.configured) return warning("Provider-neutral observability hazır; external monitoring sağlayıcısı henüz seçilmedi.", "configure_monitoring_provider", metric);
      return healthy("Observability provider sözleşmesi yapılandırılmış görünüyor.", metric);
    }),
    isolated("rate_limit", "Rate limiting", checkedAt, async () => {
      const status = rateLimitStatus(env);
      const metric = {
        provider: status.effectiveProvider,
        distributed: status.distributed,
        configured: status.configured,
        policyCount: rateLimitPolicies.length,
        dryRun: status.dryRun,
        trustProxy: status.trustProxy,
        productionReady: status.productionReady,
        distributedAcceptancePassed: status.distributedAcceptancePassed,
        issueCount: status.issues.length
      };
      if (!status.productionReady && (status.effectiveProvider === "unconfigured" || status.issues.length)) {
        return warning("Provider-neutral rate-limit hazır; production için dağıtık provider ve proxy/hash secret doğrulaması gerekir.", "configure_distributed_rate_limit", metric);
      }
      if (!status.distributed) return notConfigured("Local/test memory rate-limit aktif; çoklu instance için yeterli değil.", metric);
      if (!status.distributedAcceptancePassed) return warning("Upstash provider offline doğrulandı; gerçek staging distributed acceptance bekliyor.", "verify_staging_upstash_rate_limit", metric);
      return healthy("Dağıtık rate-limit provider ve staging kabulü hazır.", metric);
    }),
    isolated("runtime", "Çalışma zamanı", checkedAt, async () => {
      const disk = await statfs(path.parse(process.cwd()).root);
      const freeBytes = Number(disk.bavail) * Number(disk.bsize);
      return healthy("Sistem zamanı ve disk özeti okunabildi.", {
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        systemTime: checkedAt,
        freeBytes,
        retrievalMode: getRetrievalFeatureMode({ env })
      });
    })
  ]);

  const riskCount = checks.filter((item) => item.status === "warning" || item.status === "critical").length;
  checks.push({
    id: "operations_risk",
    title: "Kritik operasyon riskleri",
    status: checks.some((item) => item.status === "critical") ? "critical" : riskCount ? "warning" : "healthy",
    description: riskCount ? "İncelenmesi gereken operasyon uyarıları var." : "Kritik operasyon uyarısı yok.",
    checkedAt,
    metric: { riskCount },
    remediationCode: riskCount ? "review_operations_health" : undefined
  });
  return checks;
}

async function isolated(
  id: string,
  title: string,
  checkedAt: string,
  run: () => Promise<Omit<SystemHealthResult, "id" | "title" | "checkedAt">>
): Promise<SystemHealthResult> {
  try {
    return { id, title, checkedAt, ...(await run()) };
  } catch {
    return { id, title, checkedAt, status: "not_checked", description: "Kontrol güvenli biçimde tamamlanamadı.", remediationCode: `retry_${id}` };
  }
}

function healthy(description: string, metric?: SystemHealthResult["metric"]) {
  return { status: "healthy" as const, description, metric };
}

function warning(description: string, remediationCode: string, metric?: SystemHealthResult["metric"]) {
  return { status: "warning" as const, description, remediationCode, metric };
}

function critical(description: string, remediationCode: string, metric?: SystemHealthResult["metric"]) {
  return { status: "critical" as const, description, remediationCode, metric };
}

function notConfigured(description: string, metric?: SystemHealthResult["metric"]) {
  return { status: "not_configured" as const, description, metric };
}
