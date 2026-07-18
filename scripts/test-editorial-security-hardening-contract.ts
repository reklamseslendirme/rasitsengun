import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const migrationName = "20260718010000_harden_editorial_privileges";
const previousMigrationName = "20260717010000_add_editorial_workflow_persistence_foundation";
const migrationPath = path.join("prisma", "postgresql", "migrations", migrationName, "migration.sql");
const previousMigrationPath = path.join("prisma", "postgresql", "migrations", previousMigrationName, "migration.sql");
const expectedPreviousMigrationSha256 = "25f7a7e0ac32a0ea8f888baf56cacd790d7eb92866cf973eeb9321443ae3e799";
const editorialTables = ["EditorialItem", "EditorialRevision", "EditorialApproval", "EditorialPublication", "EditorialTargetLink"] as const;
const legacyTableNames = ["User", "AuditLog", "KnowledgeDocument", "ContentDraft", "Article", "ServiceArea", "CityServiceLanding", "FAQ", "GlossaryTerm"] as const;

function main() {
  assert.ok(existsSync(migrationPath), "hardening_migration_missing");
  const migrationSql = readFileSync(migrationPath, "utf8");
  const previousSql = readFileSync(previousMigrationPath);
  const previousSha256 = createHash("sha256").update(previousSql).digest("hex");
  let checks = 0;
  const check = (condition: boolean, message: string) => {
    assert.ok(condition, message);
    checks += 1;
  };

  check(previousSha256 === expectedPreviousMigrationSha256, "Existing persistence migration must not change.");
  check(!gitDiffIncludes("prisma/schema.prisma"), "SQLite Prisma schema must not change.");
  check(!gitDiffIncludes("prisma/postgresql/schema.prisma"), "PostgreSQL Prisma schema must not change.");
  check(editorialTables.every((table) => migrationSql.includes(`"${table}"`)), "Migration must target all five editorial tables.");
  check(legacyTableNames.every((table) => !migrationSql.includes(`"${table}"`)), "Migration must not target legacy tables.");
  check(!/\bINSERT\b/i.test(migrationSql), "Migration must not insert data.");
  check(!/\bUPDATE\b/i.test(migrationSql), "Migration must not update data.");
  check(!/\bDELETE\b/i.test(migrationSql), "Migration must not delete data.");
  check(!/\bTRUNCATE\b/i.test(migrationSql), "Migration must not truncate data.");
  check(!/\bDROP\b/i.test(migrationSql), "Migration must not drop objects.");
  check(!/\bGRANT\b[\s\S]*\bTO\s+anon\b/i.test(migrationSql), "Migration must not grant to anon.");
  check(!/\bGRANT\b[\s\S]*\bTO\s+authenticated\b/i.test(migrationSql), "Migration must not grant to authenticated.");
  check(countMatches(migrationSql, /REVOKE ALL PRIVILEGES ON TABLE "[^"]+" FROM anon;/g) === 5, "anon table revoke must cover five tables.");
  check(countMatches(migrationSql, /REVOKE ALL PRIVILEGES ON TABLE "[^"]+" FROM authenticated;/g) === 5, "authenticated table revoke must cover five tables.");
  check(countMatches(migrationSql, /REVOKE ALL PRIVILEGES ON TABLE "[^"]+" FROM PUBLIC;/g) === 5, "PUBLIC defensive table revoke must cover five tables.");
  check(/IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'anon'\)/i.test(migrationSql), "anon hardening must be guarded for generic PostgreSQL.");
  check(/IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'authenticated'\)/i.test(migrationSql), "authenticated hardening must be guarded for generic PostgreSQL.");
  check(countMatches(migrationSql, /ALTER TABLE "[^"]+" ENABLE ROW LEVEL SECURITY;/g) === 5, "RLS enable must cover five tables.");
  check(!/DISABLE ROW LEVEL SECURITY/i.test(migrationSql), "RLS disable must not exist.");
  check(!/CREATE POLICY/i.test(migrationSql), "Public policy must not be created.");
  check(!/ON ALL TABLES IN SCHEMA public/i.test(migrationSql), "Broad all-tables revoke must not be used.");
  check(!/ON ALL SEQUENCES IN SCHEMA public/i.test(migrationSql), "Broad all-sequences revoke must not be used.");
  check(!/REVOKE\s+USAGE\s+ON\s+SCHEMA\s+public/i.test(migrationSql), "Schema USAGE must not be revoked.");
  check(/REVOKE CREATE ON SCHEMA public FROM PUBLIC;/i.test(migrationSql), "PUBLIC schema CREATE defensive revoke must exist.");
  check(/REVOKE CREATE ON SCHEMA public FROM anon;/i.test(migrationSql), "anon schema CREATE defensive revoke must exist.");
  check(/REVOKE CREATE ON SCHEMA public FROM authenticated;/i.test(migrationSql), "authenticated schema CREATE defensive revoke must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM anon;/i.test(migrationSql), "Default table ACL hardening for anon must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM authenticated;/i.test(migrationSql), "Default table ACL hardening for authenticated must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon;/i.test(migrationSql), "Default sequence ACL hardening for anon must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE ALL PRIVILEGES ON SEQUENCES FROM authenticated;/i.test(migrationSql), "Default sequence ACL hardening for authenticated must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;/i.test(migrationSql), "Global default function ACL hardening for PUBLIC must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER REVOKE EXECUTE ON FUNCTIONS FROM anon;/i.test(migrationSql), "Global default function ACL hardening for anon must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER REVOKE EXECUTE ON FUNCTIONS FROM authenticated;/i.test(migrationSql), "Global default function ACL hardening for authenticated must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;/i.test(migrationSql), "Default function ACL hardening for PUBLIC must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;/i.test(migrationSql), "Default function ACL hardening for anon must exist.");
  check(/ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM authenticated;/i.test(migrationSql), "Default function ACL hardening for authenticated must exist.");
  check(!/\bservice_role\b/i.test(migrationSql), "service_role grants/revokes must not change.");
  check(!/\bOWNER\b/i.test(migrationSql), "Owner grants/revokes must not change.");
  check(!/postgres(?:ql)?:\/\/|password|secret|supabase/i.test(migrationSql), "Migration SQL must not contain secrets or connection data.");
  check(!/ALTER\s+TABLE\s+"(?!EditorialItem"|EditorialRevision"|EditorialApproval"|EditorialPublication"|EditorialTargetLink")/i.test(migrationSql), "Migration must not alter non-editorial tables.");
  check(migrationOrderIsLast(), "Migration order must be last.");

  const migrationSha256 = createHash("sha256").update(migrationSql).digest("hex");
  check(/^[a-f0-9]{64}$/.test(migrationSha256), "Migration checksum must be deterministic SHA-256.");
  assert.equal(checks, 42, "All hardening contract checks must run.");
  console.log(JSON.stringify({ status: "pass", checks, migrationName, migrationSha256 }, null, 2));
}

function countMatches(source: string, pattern: RegExp) {
  return Array.from(source.matchAll(pattern)).length;
}

function migrationOrderIsLast() {
  const migrations = readdirSync(path.join("prisma", "postgresql", "migrations"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join("prisma", "postgresql", "migrations", entry.name, "migration.sql")))
    .map((entry) => entry.name)
    .sort();
  return migrations[migrations.length - 1] === migrationName;
}

function gitDiffIncludes(filePath: string) {
  const result = spawnSync("git", ["diff", "--name-only", "--", filePath], { cwd: process.cwd(), encoding: "utf8" });
  return result.stdout.split(/\r?\n/).includes(filePath);
}

main();
