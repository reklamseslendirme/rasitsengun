import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PrismaClient, Role } from "@prisma/client";
import { canAccessAdmin } from "../lib/auth/roles";
import { hashPassword, verifyPassword } from "../lib/auth/password";
import { verifyStagingDatabaseEnvironment } from "../lib/operations/staging-database-guard";
import {
  normalizeEmail,
  provisionStagingAdministrators,
  stagingAdministratorRole,
  stagingAdministrators,
  validateStagingAdminPassword,
  type ProvisioningRepository
} from "../lib/operations/staging-admin-provisioning";

const ENV_PATH = ".env.staging.local";

async function main() {
  assert.ok(existsSync(ENV_PATH), "staging_admin_env_missing");
  const ignore = spawnSync("git", ["check-ignore", "--quiet", ENV_PATH], { cwd: process.cwd(), stdio: "ignore" });
  assert.equal(ignore.status, 0, "staging_admin_env_not_ignored");
  const fileEnv = parseEnvFile(readFileSync(ENV_PATH, "utf8"));
  const env: Record<string, string | undefined> = { ...process.env, ...fileEnv };
  const verified = verifyStagingDatabaseEnvironment(env);
  const password = validateStagingAdminPassword(process.env.STAGING_ADMIN_TEMP_PASSWORD);

  process.env.APP_ENV = "staging";
  process.env.DATABASE_URL = verified.DIRECT_URL;
  process.env.DIRECT_URL = verified.DIRECT_URL;
  const prisma = new PrismaClient();

  try {
    const result = await provisionStagingAdministrators({
      repository: prismaRepository(prisma),
      password,
      hashPassword
    });
    await verifyProvisionedAdministrators(prisma, password);
    console.log("Database target: verified staging");
    for (const administrator of stagingAdministrators) {
      const status = result.administrators.find((entry) => entry.email === normalizeEmail(administrator.email))?.status;
      console.log(`${administrator.name}: ${status ?? "verification_failed"}`);
    }
    console.log(`Role: ${result.role}`);
    console.log("Password stored as hash: yes");
    console.log("Plaintext password logged: no");
    console.log(`Other users changed: ${result.otherUsersChanged}`);
  } finally {
    await prisma.$disconnect();
  }
}

function prismaRepository(prisma: PrismaClient): ProvisioningRepository {
  return {
    transaction: (operation) => prisma.$transaction(async (transaction) => operation({
      findUserByEmail: async (email) => transaction.user.findUnique({
        where: { email },
        select: { id: true }
      }),
      upsertAdministrator: async (input) => transaction.user.upsert({
        where: { email: input.email },
        update: { name: input.name, role: Role.SUPER_ADMIN, isActive: true, passwordHash: input.passwordHash },
        create: { email: input.email, name: input.name, role: Role.SUPER_ADMIN, isActive: true, passwordHash: input.passwordHash },
        select: { id: true, email: true, name: true, role: true, isActive: true, passwordHash: true }
      }).then((user) => {
        assert.equal(user.role, stagingAdministratorRole, "staging_admin_role_write_mismatch");
        return { ...user, role: stagingAdministratorRole };
      }),
      writeAudit: async (audit) => {
        await transaction.auditLog.create({
          data: {
            actorId: null,
            action: audit.action,
            entityType: audit.entityType,
            entityId: audit.entityId,
            metadata: audit.metadata
          }
        });
      }
    }))
  };
}

async function verifyProvisionedAdministrators(prisma: PrismaClient, password: string) {
  const emails = stagingAdministrators.map((administrator) => normalizeEmail(administrator.email));
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { email: true, role: true, isActive: true, passwordHash: true }
  });
  assert.equal(users.length, stagingAdministrators.length, "staging_admin_verification_count_mismatch");
  for (const user of users) {
    assert.equal(user.role, Role.SUPER_ADMIN, "staging_admin_verification_role_mismatch");
    assert.equal(user.isActive, true, "staging_admin_verification_inactive");
    assert.ok(user.passwordHash && user.passwordHash !== password, "staging_admin_password_not_hashed");
    assert.equal(await verifyPassword(password, user.passwordHash), true, "staging_admin_password_verification_failed");
    assert.equal(await verifyPassword(`${password}x`, user.passwordHash), false, "staging_admin_wrong_password_accepted");
    assert.equal(canAccessAdmin(user.role), true, "staging_admin_authorization_rejected");
  }
}

function parseEnvFile(source: string) {
  const result: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[key] = value;
  }
  return result;
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.match(/\b(staging_[a-z0-9_]+|production_signal_rejected|presentation_mode_must_be_disabled|postgres_url_required)\b/i)?.[1]
    ?? (error instanceof Error ? error.constructor.name : "unknown_error");
}

void main().catch((error) => {
  console.error(`Staging admin provisioning failed: ${safeError(error)}`);
  process.exitCode = 1;
});
