/* eslint-disable @typescript-eslint/no-require-imports */
const { createHash, randomUUID } = require("node:crypto");
const { existsSync, mkdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const schemaDir = path.join(process.cwd(), "prisma");
const migrationsDir = path.join(schemaDir, "migrations");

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
    return "file:./dev.db";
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

  return "file:./dev.db";
}

function sqlitePathFromUrl(databaseUrl) {
  if (!databaseUrl.startsWith("file:")) {
    throw new Error(`Local db:migrate expects a SQLite file URL, received: ${databaseUrl}`);
  }

  const rawPath = databaseUrl.slice("file:".length);
  if (/^[a-zA-Z]:[\\/]/.test(rawPath) || rawPath.startsWith("/") || rawPath.startsWith("\\\\")) {
    return rawPath;
  }

  return path.resolve(schemaDir, rawPath);
}

const databaseUrl = readDatabaseUrl();
const dbPath = sqlitePathFromUrl(databaseUrl);
function readMigrations() {
  const { readdirSync } = require("node:fs");
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const migrationName = entry.name;
      const migrationPath = path.join(migrationsDir, migrationName, "migration.sql");
      const migrationSql = readFileSync(migrationPath, "utf8");
      return {
        migrationName,
        migrationSql,
        checksum: createHash("sha256").update(migrationSql).digest("hex")
      };
    })
    .sort((a, b) => a.migrationName.localeCompare(b.migrationName));
}

mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);

try {
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "checksum" TEXT NOT NULL,
      "finished_at" DATETIME,
      "migration_name" TEXT NOT NULL,
      "logs" TEXT,
      "rolled_back_at" DATETIME,
      "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "applied_steps_count" INTEGER NOT NULL DEFAULT 0
    );
  `);

  for (const { migrationName, migrationSql, checksum } of readMigrations()) {
    const existing = db
      .prepare('SELECT "id" FROM "_prisma_migrations" WHERE "migration_name" = ? AND "rolled_back_at" IS NULL')
      .get(migrationName);

    if (existing) {
      console.log(`SQLite migration already applied: ${migrationName}`);
    } else {
      db.exec("BEGIN;");
      try {
        db.exec(migrationSql);
        db.prepare(`
          INSERT INTO "_prisma_migrations"
            ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
          VALUES (?, ?, CURRENT_TIMESTAMP, ?, NULL, NULL, CURRENT_TIMESTAMP, 1)
        `).run(randomUUID(), checksum, migrationName);
        db.exec("COMMIT;");
        console.log(`SQLite migration applied: ${migrationName}`);
      } catch (error) {
        db.exec("ROLLBACK;");
        throw error;
      }
    }
  }

  const relativeDbPath = path.relative(process.cwd(), dbPath) || dbPath;
  console.log(`SQLite database ready at ${relativeDbPath}`);
} finally {
  db.exec("PRAGMA foreign_keys = ON;");
  db.close();
}
