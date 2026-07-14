import assert from "node:assert/strict";
import { canAccessAdmin, canAssignRole, canManageAiContent, canManageCases, canManageContent, canManageUnassignedIntake, canManageUserRecord, canManageUsers } from "../lib/auth/roles";

const roles = ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR", "CLIENT"] as const;

function main() {
  for (const role of roles) {
    assert.equal(canAccessAdmin(role), role !== "CLIENT");
  }
  assert.deepEqual(roles.filter(canManageUsers), ["SUPER_ADMIN", "ADMIN"]);
  assert.deepEqual(roles.filter(canManageContent), ["SUPER_ADMIN", "ADMIN", "EDITOR"]);
  assert.deepEqual(roles.filter(canManageCases), ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT"]);
  assert.deepEqual(roles.filter(canManageUnassignedIntake), ["SUPER_ADMIN", "ADMIN", "ASSISTANT"]);
  assert.deepEqual(roles.filter(canManageAiContent), ["SUPER_ADMIN", "ADMIN", "LAWYER", "ASSISTANT", "EDITOR"]);
  assert.equal(canAccessAdmin(null), false);
  assert.equal(canManageCases(undefined), false);
  assert.equal(canAssignRole("ADMIN", "SUPER_ADMIN"), false);
  assert.equal(canManageUserRecord("ADMIN", "SUPER_ADMIN"), false);
  assert.equal(canAssignRole("SUPER_ADMIN", "SUPER_ADMIN"), true);
  console.log("Auth role matrix tests passed.");
}

main();
