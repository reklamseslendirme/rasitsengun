export type VerifiedStagingDatabaseEnvironment = Record<string, string | undefined> & {
  DATABASE_URL: string;
  DIRECT_URL: string;
  STAGING_EXPECTED_HOST: string;
  STAGING_EXPECTED_DATABASE: string;
  STAGING_EXPECTED_PROJECT_REF: string;
};

export class StagingDatabaseGuardError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "StagingDatabaseGuardError";
  }
}

export function verifyStagingDatabaseEnvironment(env: Record<string, string | undefined>): VerifiedStagingDatabaseEnvironment {
  requireEqual(env.APP_ENV, "staging", "staging_app_env_required");
  requireEqual(env.STAGING_EXPECTED_PROVIDER, "supabase", "staging_supabase_provider_required");
  requireEqual(env.STAGING_DATABASE_DISPOSABLE_CONFIRMED, "true", "staging_disposable_confirmation_required");
  requireEqual(env.STAGING_BACKUP_OR_PITR_CONFIRMED, "true", "staging_backup_confirmation_required");
  requireEqual(env.STAGING_REMOTE_MIGRATION_APPROVED, "true", "staging_remote_approval_required");
  requireEqual(env.STAGING_POSTGRES_ACCEPTANCE_PASSED, "true", "staging_postgres_acceptance_required");
  requireEqual(env.PRESENTATION_MODE, "false", "presentation_mode_must_be_disabled");

  const databaseUrlValue = required(env, "DATABASE_URL");
  const directUrlValue = required(env, "DIRECT_URL");
  const expectedHost = required(env, "STAGING_EXPECTED_HOST");
  const expectedDatabase = required(env, "STAGING_EXPECTED_DATABASE");
  const expectedProjectRef = required(env, "STAGING_EXPECTED_PROJECT_REF").toLowerCase();
  const databaseUrl = parsePostgresUrl(databaseUrlValue);
  const directUrl = parsePostgresUrl(directUrlValue);

  if (!isSupabase(databaseUrl) || !isSupabase(directUrl)) throw new StagingDatabaseGuardError("staging_supabase_url_required");
  if (!hasProjectRef(databaseUrl, expectedProjectRef) || !hasProjectRef(directUrl, expectedProjectRef)) throw new StagingDatabaseGuardError("staging_project_ref_mismatch");
  if (databaseName(databaseUrl) !== expectedDatabase) throw new StagingDatabaseGuardError("staging_database_name_mismatch");
  if (databaseName(directUrl) !== expectedDatabase) throw new StagingDatabaseGuardError("staging_direct_database_name_mismatch");
  if (!hostMatches(databaseUrl.hostname, expectedHost, expectedProjectRef)) throw new StagingDatabaseGuardError("staging_database_host_mismatch");
  if (!hostMatches(directUrl.hostname, expectedHost, expectedProjectRef)) throw new StagingDatabaseGuardError("staging_direct_host_mismatch");
  if (hasProductionSignal(databaseUrl, expectedProjectRef) || hasProductionSignal(directUrl, expectedProjectRef)) throw new StagingDatabaseGuardError("production_signal_rejected");

  return {
    ...env,
    DATABASE_URL: databaseUrlValue,
    DIRECT_URL: directUrlValue,
    STAGING_EXPECTED_HOST: expectedHost,
    STAGING_EXPECTED_DATABASE: expectedDatabase,
    STAGING_EXPECTED_PROJECT_REF: expectedProjectRef
  };
}

function required(env: Record<string, string | undefined>, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new StagingDatabaseGuardError(`staging_env_missing_${key.toLowerCase()}`);
  return value;
}

function requireEqual(actual: string | undefined, expected: string, code: string) {
  if (actual !== expected) throw new StagingDatabaseGuardError(code);
}

function parsePostgresUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") throw new StagingDatabaseGuardError("postgres_url_required");
    return url;
  } catch (error) {
    if (error instanceof StagingDatabaseGuardError) throw error;
    throw new StagingDatabaseGuardError("postgres_url_required");
  }
}

function databaseName(url: URL) {
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

function isSupabase(url: URL) {
  return /(^|\.)supabase\.(com|co)$/.test(url.hostname.toLowerCase());
}

function hasProjectRef(url: URL, expectedRef: string) {
  const username = decodeURIComponent(url.username).toLowerCase();
  return url.hostname.toLowerCase().split(".").includes(expectedRef) || username.split(/[._-]/).includes(expectedRef) || username.endsWith(`.${expectedRef}`);
}

function hostMatches(host: string, contract: string, projectRef: string) {
  const normalizedHost = host.toLowerCase().replace(/\.$/, "");
  let normalizedContract = contract.toLowerCase().replace(/\.$/, "");
  normalizedContract = normalizedContract.replaceAll("{project_ref}", projectRef).replaceAll("<project_ref>", projectRef);
  if (normalizedContract.startsWith("*.")) normalizedContract = normalizedContract.slice(2);
  return normalizedHost === normalizedContract || normalizedHost.endsWith(`.${normalizedContract}`);
}

function hasProductionSignal(url: URL, expectedRef: string) {
  const scrubbed = [url.hostname, decodeURIComponent(url.username), databaseName(url)].join(" ").toLowerCase().replaceAll(expectedRef, "");
  return /(^|[._\-\s])(prod|production|live)([._\-\s]|$)/.test(scrubbed);
}
