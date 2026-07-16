import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";
import { getRateLimitConfig } from "@/lib/rate-limit/config";

export type ReadinessEnvironment = "local" | "staging" | "production";

export type ReadinessIssue = {
  code: string;
  severity: "error" | "warning";
  message: string;
};

export type ReadinessReport = {
  environment: ReadinessEnvironment;
  ok: boolean;
  issues: ReadinessIssue[];
  safeEnvironment: Record<string, string>;
};

const secretNamePattern = /(SECRET|PASSWORD|TOKEN|PRIVATE|ACCESS_KEY|API_KEY|CREDENTIAL|DIRECT_URL)/i;
const defaultAuthSecrets = new Set([
  "change-this-with-a-long-random-secret",
  "dev-secret-change-before-production",
  "security-test-secret-value"
]);

export function evaluateProductionReadiness(env: Record<string, string | undefined>): ReadinessReport {
  const environment = deploymentEnvironment(env);
  const issues: ReadinessIssue[] = [];
  const production = environment === "production";
  const rateLimit = getRateLimitConfig(env);

  if (production && truthy(env.PRESENTATION_MODE)) {
    issues.push(error("presentation_mode_production", "PRESENTATION_MODE cannot be enabled in production."));
  }

  if (production && isSqliteUrl(env.DATABASE_URL)) {
    issues.push(error("sqlite_production", "Production DATABASE_URL must use PostgreSQL, not SQLite."));
  }

  if (production && provider(env.STORAGE_PROVIDER, "LOCAL") === "LOCAL") {
    issues.push(error("local_storage_production", "Production storage must use S3/R2/MinIO, not LOCAL."));
  }

  if (production && (!env.AUTH_SECRET?.trim() || defaultAuthSecrets.has(env.AUTH_SECRET.trim()))) {
    issues.push(error("default_auth_secret", "Production AUTH_SECRET must be unique, long and random."));
  }

  if (production && !isHttpsUrl(env.NEXT_PUBLIC_SITE_URL)) {
    issues.push(error("canonical_https_required", "Production NEXT_PUBLIC_SITE_URL must be an HTTPS URL."));
  }

  for (const key of Object.keys(env)) {
    if (key.startsWith("NEXT_PUBLIC_") && secretNamePattern.test(key) && env[key]?.trim()) {
      issues.push(error("public_secret_env", `Public environment variable ${key} looks secret-bearing.`));
    }
  }

  if (production && provider(env.MAIL_PROVIDER, "MOCK") === "MOCK") {
    issues.push(error("mock_mail_production", "Production MAIL_PROVIDER must not be MOCK."));
  }

  if (production && provider(env.MAIL_PROVIDER, "MOCK") === "SMTP") {
    if (!env.MAIL_FROM_ADDRESS?.trim()) {
      issues.push(error("mail_from_missing", "Production MAIL_FROM_ADDRESS must be configured."));
    }
    if (env.SMTP_SECURE !== "true" && env.SMTP_REQUIRE_TLS !== "true") {
      issues.push(error("smtp_tls_required", "Production SMTP must require TLS or STARTTLS."));
    }
    if (!env.SMTP_USER?.trim() || !env.SMTP_PASSWORD?.trim()) {
      issues.push(error("smtp_auth_missing", "Production SMTP auth credentials must be configured."));
    }
  }

  if (production && provider(env.RATE_LIMIT_PROVIDER, "MEMORY") !== "UPSTASH") {
    issues.push(error("rate_limit_provider_not_distributed", "Production RATE_LIMIT_PROVIDER must use the configured UPSTASH distributed provider."));
  }

  if (production && provider(env.RATE_LIMIT_PROVIDER, "MEMORY") === "UPSTASH") {
    if (!env.UPSTASH_REDIS_REST_URL?.trim()) issues.push(error("upstash_url_missing", "Production Upstash REST URL must be configured server-side."));
    if (!env.UPSTASH_REDIS_REST_TOKEN?.trim()) issues.push(error("upstash_token_missing", "Production Upstash REST token must be configured server-side."));
    for (const code of rateLimit.issues.filter((issue) => issue.startsWith("upstash_url_") || issue === "rate_limit_provider_timeout_invalid")) {
      if (!issues.some((issue) => issue.code === code)) issues.push(error(code, "Production Upstash provider configuration is invalid."));
    }
  }

  if (production && !env.RATE_LIMIT_HASH_SECRET?.trim()) {
    issues.push(error("rate_limit_hash_secret_missing", "Production RATE_LIMIT_HASH_SECRET must be set."));
  }

  if (production && truthy(env.RATE_LIMIT_DRY_RUN)) {
    issues.push(error("rate_limit_dry_run_production", "Production RATE_LIMIT_DRY_RUN must be false."));
  }

  if (production && !truthy(env.RATE_LIMIT_TRUST_PROXY)) {
    issues.push(error("rate_limit_proxy_contract_missing", "Production client IP trust contract must be explicit."));
  }

  if (production && truthy(env.S3_BUCKET_PUBLIC)) {
    issues.push(error("public_bucket_production", "Production bucket must remain private; S3_BUCKET_PUBLIC must be false."));
  }

  if (production && ["debug", "trace"].includes((env.LOG_LEVEL ?? "").trim().toLowerCase())) {
    issues.push(error("debug_log_production", "Production LOG_LEVEL must not be debug or trace."));
  }

  if (isHybridActive(env) && !truthy(env.HYBRID_ACTIVE_READINESS_CONFIRMED)) {
    issues.push(error("hybrid_active_without_readiness", "hybrid_active requires explicit readiness confirmation."));
  }

  if (environment === "staging" && truthy(env.PRESENTATION_MODE)) {
    issues.push(error("presentation_mode_staging", "PRESENTATION_MODE must stay local-only and disabled in staging."));
  }

  if (environment === "staging" && env.NEXT_PUBLIC_SITE_URL && !isHttpsUrl(env.NEXT_PUBLIC_SITE_URL)) {
    issues.push(error("staging_https_required", "Staging canonical URL must use HTTPS when configured."));
  }

  if (environment !== "production" && truthy(env.PRESENTATION_MODE) && !isSqliteUrl(env.DATABASE_URL)) {
    issues.push(warning("presentation_mode_nonlocal_database", "Presentation mode is intended for local SQLite only."));
  }

  return {
    environment,
    ok: issues.every((issue) => issue.severity !== "error"),
    issues,
    safeEnvironment: redactEnvironment(env)
  };
}

export function deploymentEnvironment(env: Record<string, string | undefined>): ReadinessEnvironment {
  const runtime = classifyRuntimeEnvironment(env);
  if (runtime === "staging") return "staging";
  if (runtime === "production") return "production";
  return "local";
}

export function redactEnvironment(env: Record<string, string | undefined>) {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    result[key] = secretNamePattern.test(key) ? "[REDACTED]" : value;
  }
  return result;
}

export function inspectPostgresMigrationPreflight(input: {
  databaseUrl?: string;
  directUrl?: string;
  migrations: string[];
}) {
  const issues: ReadinessIssue[] = [];
  if (!isPostgresUrl(input.databaseUrl)) issues.push(error("database_url_not_postgres", "DATABASE_URL must be PostgreSQL for migration deploy."));
  if (!isPostgresUrl(input.directUrl)) issues.push(error("direct_url_not_postgres", "DIRECT_URL must be PostgreSQL for migration deploy."));
  if (!input.migrations.length) issues.push(error("no_postgres_migrations", "PostgreSQL migration chain is empty."));
  if (input.databaseUrl && input.directUrl && input.databaseUrl === input.directUrl) {
    issues.push(warning("pooled_and_direct_match", "DATABASE_URL and DIRECT_URL are identical; confirm this is not a pooler URL."));
  }

  return {
    ok: issues.every((issue) => issue.severity !== "error"),
    issues,
    migrationCount: input.migrations.length,
    remoteConnectionAttempted: false
  };
}

function error(code: string, message: string): ReadinessIssue {
  return { code, severity: "error", message };
}

function warning(code: string, message: string): ReadinessIssue {
  return { code, severity: "warning", message };
}

function provider(value: string | undefined, fallback: string) {
  return (value ?? fallback).trim().toUpperCase();
}

function truthy(value: string | undefined) {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

function isSqliteUrl(value: string | undefined) {
  const clean = (value ?? "").trim().toLowerCase();
  return !clean || clean.startsWith("file:") || clean.startsWith("sqlite:");
}

function isPostgresUrl(value: string | undefined) {
  return /^postgres(?:ql)?:\/\//i.test((value ?? "").trim());
}

function isHttpsUrl(value: string | undefined) {
  try {
    return new URL(value ?? "").protocol === "https:";
  } catch {
    return false;
  }
}

function isHybridActive(env: Record<string, string | undefined>) {
  return env.SEMANTIC_RETRIEVAL_ENABLED === "true" &&
    (env.RETRIEVAL_MODE ?? "").trim().toLowerCase() === "hybrid_active";
}
