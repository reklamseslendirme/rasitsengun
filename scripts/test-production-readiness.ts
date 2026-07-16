import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import {
  deploymentEnvironment,
  evaluateProductionReadiness,
  inspectPostgresMigrationPreflight,
  redactEnvironment
} from "../lib/config/production-readiness";

const productionBase = {
  APP_ENV: "production",
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://app:secret@db.example.test:5432/app",
  DIRECT_URL: "postgresql://migration:secret@db.example.test:5432/app",
  AUTH_SECRET: "a-long-random-production-secret-value-2026",
  NEXT_PUBLIC_SITE_URL: "https://rasitsengun.av.tr",
  PRESENTATION_MODE: "false",
  STORAGE_PROVIDER: "S3",
  S3_BUCKET_PUBLIC: "false",
  MAIL_PROVIDER: "SMTP",
  SMTP_HOST: "smtp.example.test",
  SMTP_PORT: "587",
  SMTP_SECURE: "false",
  SMTP_REQUIRE_TLS: "true",
  SMTP_USER: "mailer",
  SMTP_PASSWORD: "secret",
  MAIL_FROM_ADDRESS: "info@rasitsengun.av.tr",
  RATE_LIMIT_PROVIDER: "upstash",
  UPSTASH_REDIS_REST_URL: "https://offline-production-fixture.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "offline-production-token",
  RATE_LIMIT_HASH_SECRET: "rate-limit-production-secret-2026",
  RATE_LIMIT_TRUST_PROXY: "true",
  RATE_LIMIT_DRY_RUN: "false",
  SEMANTIC_RETRIEVAL_ENABLED: "false",
  RETRIEVAL_MODE: "lexical",
  LOG_LEVEL: "info"
} satisfies Record<string, string>;

function expectError(code: string, env: Record<string, string | undefined>) {
  const report = evaluateProductionReadiness(env);
  assert.equal(report.ok, false, `${code} should fail readiness`);
  assert.ok(report.issues.some((issue) => issue.code === code), `${code} should be reported`);
}

expectError("presentation_mode_production", { ...productionBase, PRESENTATION_MODE: "true" });
expectError("sqlite_production", { ...productionBase, DATABASE_URL: "file:./dev.db" });
expectError("local_storage_production", { ...productionBase, STORAGE_PROVIDER: "LOCAL" });
expectError("default_auth_secret", { ...productionBase, AUTH_SECRET: "change-this-with-a-long-random-secret" });
expectError("canonical_https_required", { ...productionBase, NEXT_PUBLIC_SITE_URL: "http://rasitsengun.av.tr" });
expectError("public_secret_env", { ...productionBase, NEXT_PUBLIC_SECRET_KEY: "leak" });
expectError("mock_mail_production", { ...productionBase, MAIL_PROVIDER: "MOCK" });
expectError("smtp_tls_required", { ...productionBase, SMTP_REQUIRE_TLS: "false", SMTP_SECURE: "false" });
expectError("smtp_auth_missing", { ...productionBase, SMTP_USER: "", SMTP_PASSWORD: "" });
expectError("mail_from_missing", { ...productionBase, MAIL_FROM_ADDRESS: "" });
expectError("rate_limit_provider_not_distributed", { ...productionBase, RATE_LIMIT_PROVIDER: "memory" });
expectError("rate_limit_hash_secret_missing", { ...productionBase, RATE_LIMIT_HASH_SECRET: "" });
expectError("rate_limit_dry_run_production", { ...productionBase, RATE_LIMIT_DRY_RUN: "true" });
expectError("rate_limit_proxy_contract_missing", { ...productionBase, RATE_LIMIT_TRUST_PROXY: "false" });
expectError("upstash_url_missing", { ...productionBase, UPSTASH_REDIS_REST_URL: "" });
expectError("upstash_token_missing", { ...productionBase, UPSTASH_REDIS_REST_TOKEN: "" });
expectError("upstash_url_https_required", { ...productionBase, UPSTASH_REDIS_REST_URL: "http://offline-production-fixture.upstash.io" });
expectError("upstash_url_credentials_rejected", { ...productionBase, UPSTASH_REDIS_REST_URL: "https://user:pass@offline-production-fixture.upstash.io" });
expectError("public_bucket_production", { ...productionBase, S3_BUCKET_PUBLIC: "true" });
expectError("hybrid_active_without_readiness", {
  ...productionBase,
  SEMANTIC_RETRIEVAL_ENABLED: "true",
  RETRIEVAL_MODE: "hybrid_active"
});

const redacted = redactEnvironment({
  SMTP_PASSWORD: "secret",
  S3_SECRET_ACCESS_KEY: "secret",
  UPSTASH_REDIS_REST_TOKEN: "upstash-secret",
  NEXT_PUBLIC_SITE_URL: "https://rasitsengun.av.tr"
});
assert.equal(redacted.SMTP_PASSWORD, "[REDACTED]");
assert.equal(redacted.S3_SECRET_ACCESS_KEY, "[REDACTED]");
assert.equal(redacted.UPSTASH_REDIS_REST_TOKEN, "[REDACTED]");
assert.equal(redacted.NEXT_PUBLIC_SITE_URL, "https://rasitsengun.av.tr");
assert.ok(!JSON.stringify(redacted).includes("secret"));

const migrations = readdirSync("prisma/postgresql/migrations", { withFileTypes: true })
  .filter((item) => item.isDirectory())
  .map((item) => item.name);
const preflight = inspectPostgresMigrationPreflight({
  databaseUrl: productionBase.DATABASE_URL,
  directUrl: productionBase.DIRECT_URL,
  migrations
});
assert.equal(preflight.ok, true);
assert.equal(preflight.remoteConnectionAttempted, false);
assert.ok(preflight.migrationCount >= 1);

assert.equal(deploymentEnvironment({ APP_ENV: "staging", NODE_ENV: "production" }), "staging");
assert.equal(deploymentEnvironment({ APP_ENV: "production", NODE_ENV: "development" }), "production");
assert.equal(deploymentEnvironment({ APP_ENV: "local", NODE_ENV: "development" }), "local");

const localPresentation = evaluateProductionReadiness({
  APP_ENV: "local",
  NODE_ENV: "development",
  DATABASE_URL: "file:./dev.db",
  PRESENTATION_MODE: "true",
  STORAGE_PROVIDER: "LOCAL",
  MAIL_PROVIDER: "MOCK",
  NEXT_PUBLIC_SITE_URL: "https://rasitsengun.av.tr",
  AUTH_SECRET: "local-demo-secret"
});
assert.equal(localPresentation.ok, true);
assert.equal(localPresentation.environment, "local");

const cleanProduction = evaluateProductionReadiness(productionBase);
assert.equal(cleanProduction.ok, true);

console.log("Production readiness config tests passed.");
