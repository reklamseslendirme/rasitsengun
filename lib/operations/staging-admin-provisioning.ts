export const stagingAdministrators = [
  { name: "Muhammet Raşit Şengün", email: "r.sengun@rasitsengun.av.tr" },
  { name: "Yusuf SELEK", email: "yusufmertselek@gmail.com" }
] as const;

export const stagingAdministratorRole = "SUPER_ADMIN" as const;

export type StagingAdministratorRole = typeof stagingAdministratorRole;

export type ProvisionedAdministrator = {
  id: string;
  email: string;
  name: string | null;
  role: StagingAdministratorRole;
  isActive: boolean;
  passwordHash: string | null;
};

export type ProvisioningTransaction = {
  findUserByEmail(email: string): Promise<{ id: string } | null>;
  upsertAdministrator(input: {
    email: string;
    name: string;
    role: StagingAdministratorRole;
    isActive: true;
    passwordHash: string;
  }): Promise<ProvisionedAdministrator>;
  writeAudit(input: {
    action: string;
    entityType: "User";
    entityId: string;
    metadata: Record<string, string | boolean>;
  }): Promise<void>;
};

export type ProvisioningRepository = {
  transaction<T>(operation: (transaction: ProvisioningTransaction) => Promise<T>): Promise<T>;
};

export type ProvisioningResult = {
  administrators: Array<{ email: string; status: "created" | "updated" }>;
  role: StagingAdministratorRole;
  passwordStoredAsHash: true;
  plaintextPasswordLogged: false;
  otherUsersChanged: 0;
};

const placeholderFragments = ["change-me", "changeme", "placeholder", "password", "example", "demo", "temporary"];

export class StagingAdminProvisioningError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "StagingAdminProvisioningError";
  }
}

export function validateStagingAdminPassword(password: string | undefined): string {
  if (!password) throw new StagingAdminProvisioningError("staging_admin_password_missing");
  if (password.length < 14) throw new StagingAdminProvisioningError("staging_admin_password_too_short");
  if (!/[A-Z]/.test(password)) throw new StagingAdminProvisioningError("staging_admin_password_uppercase_required");
  if (!/[a-z]/.test(password)) throw new StagingAdminProvisioningError("staging_admin_password_lowercase_required");
  if (!/\d/.test(password)) throw new StagingAdminProvisioningError("staging_admin_password_digit_required");
  if (!/[^A-Za-z0-9]/.test(password)) throw new StagingAdminProvisioningError("staging_admin_password_special_required");
  const normalized = password.toLowerCase();
  if (placeholderFragments.some((fragment) => normalized.includes(fragment))) throw new StagingAdminProvisioningError("staging_admin_password_placeholder_rejected");
  return password;
}

export async function provisionStagingAdministrators(input: {
  repository: ProvisioningRepository;
  password: string;
  hashPassword(password: string): Promise<string>;
}): Promise<ProvisioningResult> {
  const password = validateStagingAdminPassword(input.password);
  const administrators = await Promise.all(stagingAdministrators.map(async (administrator) => ({
    ...administrator,
    email: normalizeEmail(administrator.email),
    passwordHash: await input.hashPassword(password)
  })));

  return input.repository.transaction(async (transaction) => {
    const results: ProvisioningResult["administrators"] = [];
    for (const administrator of administrators) {
      const existing = await transaction.findUserByEmail(administrator.email);
      const user = await transaction.upsertAdministrator({
        email: administrator.email,
        name: administrator.name,
        role: stagingAdministratorRole,
        isActive: true,
        passwordHash: administrator.passwordHash
      });
      await transaction.writeAudit({
        action: existing ? "staging.admin.updated" : "staging.admin.created",
        entityType: "User",
        entityId: user.id,
        metadata: {
          scope: "staging_admin_provisioning",
          email: administrator.email,
          role: stagingAdministratorRole,
          active: true,
          passwordStoredAsHash: true
        }
      });
      results.push({ email: administrator.email, status: existing ? "updated" : "created" });
    }
    return {
      administrators: results,
      role: stagingAdministratorRole,
      passwordStoredAsHash: true,
      plaintextPasswordLogged: false,
      otherUsersChanged: 0
    };
  });
}

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}
