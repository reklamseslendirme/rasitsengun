import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { canAccessAdmin } from "../lib/auth/roles";
import { hashPassword, verifyPassword } from "../lib/auth/password";
import { StagingDatabaseGuardError, verifyStagingDatabaseEnvironment } from "../lib/operations/staging-database-guard";
import {
  provisionStagingAdministrators,
  stagingAdministratorRole,
  stagingAdministrators,
  StagingAdminProvisioningError,
  validateStagingAdminPassword,
  type ProvisionedAdministrator,
  type ProvisioningRepository,
  type ProvisioningTransaction
} from "../lib/operations/staging-admin-provisioning";

let assertions = 0;

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  verifyPasswordPolicy();
  verifyEnvironmentGuard();
  await verifyProvisioningLifecycle();
  await verifyRollback();
  console.log(`Staging admin provisioning offline tests passed (${assertions} checks).`);
}

function verifyPasswordPolicy() {
  assert.throws(() => validateStagingAdminPassword(undefined), isProvisioningError("staging_admin_password_missing"));
  assert.throws(() => validateStagingAdminPassword("short"), isProvisioningError("staging_admin_password_too_short"));
  assert.throws(() => validateStagingAdminPassword(`${"A".repeat(14)}1!`), isProvisioningError("staging_admin_password_lowercase_required"));
  assert.throws(() => validateStagingAdminPassword(`${"a".repeat(14)}1!`), isProvisioningError("staging_admin_password_uppercase_required"));
  assert.throws(() => validateStagingAdminPassword(`${"Aa".repeat(7)}!`), isProvisioningError("staging_admin_password_digit_required"));
  assert.throws(() => validateStagingAdminPassword(`${"Aa1".repeat(5)}`), isProvisioningError("staging_admin_password_special_required"));
  assert.throws(() => validateStagingAdminPassword(["Change", "Me", "!2026", "Aa"].join("")), isProvisioningError("staging_admin_password_placeholder_rejected"));
  assertions += 7;
  check(validateStagingAdminPassword(strongPassword()).length >= 14, "Strong runtime password must pass.");
}

function verifyEnvironmentGuard() {
  const valid = fixtureEnvironment();
  check(verifyStagingDatabaseEnvironment(valid).APP_ENV === "staging", "Valid staging identity must pass.");
  assert.throws(() => verifyStagingDatabaseEnvironment({ ...valid, APP_ENV: "local" }), isDatabaseGuardError("staging_app_env_required"));
  assert.throws(() => verifyStagingDatabaseEnvironment({ ...valid, APP_ENV: "production" }), isDatabaseGuardError("staging_app_env_required"));
  assert.throws(() => verifyStagingDatabaseEnvironment({ ...valid, STAGING_EXPECTED_PROJECT_REF: "wrongproject" }), isDatabaseGuardError("staging_project_ref_mismatch"));
  assert.throws(() => verifyStagingDatabaseEnvironment({ ...valid, STAGING_POSTGRES_ACCEPTANCE_PASSED: "false" }), isDatabaseGuardError("staging_postgres_acceptance_required"));
  assertions += 4;
}

async function verifyProvisioningLifecycle() {
  const repository = new MemoryProvisioningRepository([
    user("unrelated-user@example.test", "Unrelated User", "CLIENT", true, await hashPassword(strongPassword())),
    user(stagingAdministrators[0].email.toUpperCase(), "Old Name", "CLIENT", false, await hashPassword(strongPassword()))
  ]);
  const unrelatedBefore = repository.snapshot("unrelated-user@example.test");
  const password = strongPassword();
  const capturedLogs: string[] = [];
  const originalLog = console.log;
  console.log = (...values: unknown[]) => { capturedLogs.push(values.map(String).join(" ")); };
  let first;
  try {
    first = await provisionStagingAdministrators({ repository, password, hashPassword });
  } finally {
    console.log = originalLog;
  }

  check(first.administrators.filter((entry) => entry.status === "created").length === 1, "First run must create one missing administrator.");
  check(first.administrators.filter((entry) => entry.status === "updated").length === 1, "First run must update one existing administrator.");
  check(repository.userCount() === 3, "First run must not create duplicate or unrelated users.");
  check(repository.snapshot("unrelated-user@example.test") === unrelatedBefore, "Unrelated user must remain unchanged.");
  check(!capturedLogs.join("\n").includes(password), "Plaintext password must not be logged.");
  check(repository.audits.every((entry) => !JSON.stringify(entry).includes(password)), "Audit metadata must not contain plaintext password.");

  for (const administrator of stagingAdministrators) {
    const stored = repository.get(administrator.email);
    check(stored?.role === stagingAdministratorRole && stored.isActive, "Administrator must be active SUPER_ADMIN.");
    check(Boolean(stored?.passwordHash && stored.passwordHash !== password), "Password must be stored only as hash.");
    check(Boolean(stored?.passwordHash && await verifyPassword(password, stored.passwordHash)), "Stored hash must verify runtime password.");
    check(Boolean(stored?.passwordHash && !(await verifyPassword(`${password}x`, stored.passwordHash))), "Wrong password must fail verification.");
    check(canAccessAdmin(stored?.role), "Provisioned role must satisfy admin authorization.");
  }

  const second = await provisionStagingAdministrators({ repository, password: strongPassword(), hashPassword });
  check(second.administrators.every((entry) => entry.status === "updated"), "Second run must update without duplicates.");
  check(repository.userCount() === 3, "Second run must remain idempotent.");
  check(first.otherUsersChanged === 0 && second.otherUsersChanged === 0, "Other users changed count must remain zero.");
}

async function verifyRollback() {
  const existing = user("rollback-user@example.test", "Rollback User", "CLIENT", true, await hashPassword(strongPassword()));
  const repository = new MemoryProvisioningRepository([existing]);
  repository.failAudit = true;
  const before = repository.fullSnapshot();
  await assert.rejects(() => provisionStagingAdministrators({ repository, password: strongPassword(), hashPassword }), /controlled_audit_failure/);
  assertions += 1;
  check(repository.fullSnapshot() === before, "Transaction failure must roll back all user and audit writes.");
}

type MemoryUser = Omit<ProvisionedAdministrator, "role"> & { role: "SUPER_ADMIN" | "CLIENT" };

class MemoryProvisioningRepository implements ProvisioningRepository {
  private users: Map<string, MemoryUser>;
  readonly audits: Array<Record<string, unknown>> = [];
  failAudit = false;

  constructor(users: MemoryUser[]) {
    this.users = new Map(users.map((entry) => [normalize(entry.email), structuredClone(entry)]));
  }

  async transaction<T>(operation: (transaction: ProvisioningTransaction) => Promise<T>): Promise<T> {
    const workingUsers = new Map(Array.from(this.users.entries()).map(([email, entry]) => [email, structuredClone(entry)]));
    const workingAudits = this.audits.map((entry) => structuredClone(entry));
    const transaction: ProvisioningTransaction = {
      findUserByEmail: async (email) => {
        const entry = workingUsers.get(normalize(email));
        return entry ? { id: entry.id } : null;
      },
      upsertAdministrator: async (input) => {
        const email = normalize(input.email);
        const existing = workingUsers.get(email);
        const next: ProvisionedAdministrator = {
          id: existing?.id ?? randomUUID(),
          email,
          name: input.name,
          role: input.role,
          isActive: input.isActive,
          passwordHash: input.passwordHash
        };
        workingUsers.set(email, next);
        return structuredClone(next);
      },
      writeAudit: async (audit) => {
        if (this.failAudit) throw new Error("controlled_audit_failure");
        workingAudits.push(structuredClone(audit));
      }
    };
    const result = await operation(transaction);
    this.users = workingUsers;
    this.audits.splice(0, this.audits.length, ...workingAudits);
    return result;
  }

  get(email: string) {
    const entry = this.users.get(normalize(email));
    return entry ? structuredClone(entry) : null;
  }

  userCount() {
    return this.users.size;
  }

  snapshot(email: string) {
    return JSON.stringify(this.get(email));
  }

  fullSnapshot() {
    return JSON.stringify({ users: Array.from(this.users.entries()), audits: this.audits });
  }
}

function fixtureEnvironment(): Record<string, string> {
  const projectRef = "fixtureproject";
  const scheme = "postgresql";
  const databasePassword = randomBytes(8).toString("hex");
  const host = "aws-0-eu-central-1.pooler.supabase.com";
  return {
    APP_ENV: "staging",
    PRESENTATION_MODE: "false",
    STAGING_EXPECTED_PROVIDER: "supabase",
    STAGING_EXPECTED_HOST: "*.supabase.com",
    STAGING_EXPECTED_DATABASE: "postgres",
    STAGING_EXPECTED_PROJECT_REF: projectRef,
    STAGING_DATABASE_DISPOSABLE_CONFIRMED: "true",
    STAGING_BACKUP_OR_PITR_CONFIRMED: "true",
    STAGING_REMOTE_MIGRATION_APPROVED: "true",
    STAGING_POSTGRES_ACCEPTANCE_PASSED: "true",
    DATABASE_URL: `${scheme}://postgres.${projectRef}:${databasePassword}@${host}:6543/postgres`,
    DIRECT_URL: `${scheme}://postgres.${projectRef}:${databasePassword}@${host}:5432/postgres`
  };
}

function strongPassword() {
  return `Aa1!${randomBytes(12).toString("hex")}`;
}

function user(email: string, name: string, role: MemoryUser["role"], isActive: boolean, passwordHash: string): MemoryUser {
  return {
    id: randomUUID(),
    email,
    name,
    role,
    isActive,
    passwordHash
  };
}

function normalize(email: string) {
  return email.trim().toLowerCase();
}

function isProvisioningError(code: string) {
  return (error: unknown) => error instanceof StagingAdminProvisioningError && error.code === code;
}

function isDatabaseGuardError(code: string) {
  return (error: unknown) => error instanceof StagingDatabaseGuardError && error.code === code;
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Staging admin provisioning offline tests failed.");
  process.exitCode = 1;
});
