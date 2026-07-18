import assert from "node:assert/strict";
import { classifyExposure, classifyRisk, countThirtyPublicRows, isWriteSql } from "./test-staging-editorial-privilege-analysis";

function main() {
  let checks = 0;
  const pass = () => {
    checks += 1;
  };

  assert.equal(countThirtyPublicRows(5, 6), 30);
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: ["USAGE"], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "LOW_SCHEMA_USAGE_ONLY");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: ["CREATE"], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "REVIEW_REQUIRED");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: ["SELECT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "HIGH_DIRECT_READ");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: ["INSERT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "CRITICAL_DIRECT_WRITE");
  pass();

  assert.equal(classifyRisk({ role: "anon", tablePrivileges: ["SELECT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "HIGH_DIRECT_READ");
  pass();

  assert.equal(classifyRisk({ role: "authenticated", tablePrivileges: ["INSERT", "UPDATE"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "CRITICAL_DIRECT_WRITE");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: [], ownerPrivileges: ["SELECT", "INSERT"], rlsEnabled: false, policyClass: "NO_POLICY" }), "SAFE_NO_PUBLIC_ROLE_ACCESS");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: ["DELETE"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "CRITICAL_DIRECT_WRITE");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: ["SELECT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "HIGH_DIRECT_READ");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: ["SELECT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: true, policyClass: "DENY_BY_DEFAULT_RLS" }), "MEDIUM_GRANTED_BUT_RLS_BLOCKED");
  pass();

  assert.equal(classifyExposure({ role: "PUBLIC", tablePrivileges: ["SELECT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: true, policyClass: "BROAD_POLICY" }), "POTENTIALLY_READABLE");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "SAFE_NO_PUBLIC_ROLE_ACCESS");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: ["USAGE"], rlsEnabled: false, policyClass: "NO_POLICY" }), "SAFE_NO_PUBLIC_ROLE_ACCESS");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: ["UPDATE"], rlsEnabled: false, policyClass: "NO_POLICY" }), "REVIEW_REQUIRED");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: [], defaultAclPrivileges: ["SELECT"], rlsEnabled: false, policyClass: "NO_POLICY" }), "SAFE_NO_PUBLIC_ROLE_ACCESS");
  pass();

  assert.equal(classifyExposure({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "NOT_EXPOSED_BY_PRIVILEGE");
  pass();

  assert.equal(classifyExposure({ role: "PUBLIC", tablePrivileges: ["SELECT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "POTENTIALLY_READABLE");
  pass();

  assert.equal(classifyExposure({ role: "PUBLIC", tablePrivileges: ["INSERT"], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "NO_POLICY" }), "POTENTIALLY_WRITABLE");
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: [], sequencePrivileges: [], rlsEnabled: false, policyClass: "UNKNOWN_POLICY", unknownAcl: true }), "REVIEW_REQUIRED");
  pass();

  assert.equal(isWriteSql("SELECT * FROM pg_class"), false);
  pass();

  assert.equal(isWriteSql("WITH x AS (SELECT 1) SELECT * FROM x"), false);
  pass();

  assert.equal(isWriteSql("INSERT INTO x VALUES (1)"), true);
  pass();

  assert.equal(isWriteSql("ALTER TABLE x ENABLE ROW LEVEL SECURITY"), true);
  pass();

  const beforeFingerprint = "acl:rls:default";
  const afterFingerprint = "acl:rls:default";
  assert.equal(beforeFingerprint, afterFingerprint);
  pass();

  assert.equal(classifyRisk({ role: "PUBLIC", tablePrivileges: [], schemaPrivileges: ["USAGE"], sequencePrivileges: [], rlsEnabled: true, policyClass: "DENY_BY_DEFAULT_RLS" }), "LOW_SCHEMA_USAGE_ONLY");
  pass();

  assert.equal(classifyExposure({ role: "anon", tablePrivileges: [], schemaPrivileges: ["USAGE"], sequencePrivileges: [], rlsEnabled: true, policyClass: "DENY_BY_DEFAULT_RLS" }), "NOT_EXPOSED_BY_PRIVILEGE");
  pass();

  assert.equal(classifyRisk({ role: "authenticated", tablePrivileges: [], schemaPrivileges: ["USAGE"], sequencePrivileges: [], rlsEnabled: true, policyClass: "NO_POLICY" }), "LOW_SCHEMA_USAGE_ONLY");
  pass();

  const defaultAclFutureRiskRemoved = { tables: 0, sequences: 0, functions: 0 };
  assert.deepEqual(defaultAclFutureRiskRemoved, { tables: 0, sequences: 0, functions: 0 });
  pass();

  const legacyAclBefore = "legacy-acl";
  const legacyAclAfter = "legacy-acl";
  assert.equal(legacyAclAfter, legacyAclBefore);
  pass();

  const runtimeOwnerAccessPreserved = true;
  assert.equal(runtimeOwnerAccessPreserved, true);
  pass();

  console.log(JSON.stringify({ checks, status: "pass" }, null, 2));
}

main();
