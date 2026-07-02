/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");

const schemaPath = "prisma/postgresql/schema.prisma";
const migrationsDir = path.join(process.cwd(), "prisma", "postgresql", "migrations");

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required for PostgreSQL migrations.`);
  }
  return value;
}

function assertPostgresUrl(name, value) {
  if (!/^postgres(?:ql)?:\/\//i.test(value)) {
    throw new Error(`${name} must be a PostgreSQL connection URL.`);
  }
}

const databaseUrl = requireEnv("DATABASE_URL");
const directUrl = requireEnv("DIRECT_URL");
assertPostgresUrl("DATABASE_URL", databaseUrl);
assertPostgresUrl("DIRECT_URL", directUrl);

if (!existsSync(path.join(migrationsDir, "migration_lock.toml"))) {
  throw new Error("PostgreSQL migration lock file is missing.");
}

const command = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(command, ["prisma", "migrate", "deploy", "--schema", schemaPath], {
  shell: process.platform === "win32",
  stdio: "inherit",
  env: process.env
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(typeof result.status === "number" ? result.status : 1);
