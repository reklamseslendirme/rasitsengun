/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");

function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  const envPath = path.join(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return undefined;
  }

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      continue;
    }

    const match = line.match(/^\s*DATABASE_URL\s*=\s*(.+)\s*$/);
    if (match) {
      return unquote(match[1]);
    }
  }

  return undefined;
}

const databaseUrl = readDatabaseUrl();
const isPostgres = /^postgres(?:ql)?:\/\//i.test(databaseUrl ?? "");
const schema = isPostgres
  ? "prisma/postgresql/schema.prisma"
  : "prisma/schema.prisma";

console.log(
  `[prisma] Generating client with ${isPostgres ? "PostgreSQL" : "SQLite"} schema (${schema})`
);

const command = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(command, ["prisma", "generate", "--schema", schema], {
  shell: process.platform === "win32",
  stdio: "inherit"
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(typeof result.status === "number" ? result.status : 1);
