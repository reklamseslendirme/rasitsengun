import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { copyFile, lstat, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  assertExistingPathContained,
  assertLocalOperationsEnvironment,
  assertSafeRelativePath,
  fileExists,
  isSafeSqlIdentifier,
  OperationSafetyError,
  resolveContainedPath,
  sanitizeOperationError,
  sha256File,
  sqliteDatasourceUrl
} from "@/lib/operations/local-safety";

export const backupFormatVersion = "1";
const backupIdPattern = /^\d{8}T\d{9}Z$/;
const checksumPattern = /^[a-f0-9]{64}$/;
const forbiddenSegments = new Set([".env", ".env.local", ".next", "node_modules", ".git", "cache", "logs"]);

export type BackupStorageFile = { path: string; size: number; checksum: string };
export type BackupManifest = {
  formatVersion: string;
  createdAt: string;
  gitCommit: string;
  applicationVersion: string;
  databaseEngine: "sqlite";
  databaseFilename: "database/app.db";
  databaseSize: number;
  databaseChecksum: string;
  databaseJournalMode: string;
  requiredTables: string[];
  storageFileCount: number;
  storageTotalBytes: number;
  storageFiles: BackupStorageFile[];
  backupMode: "sqlite-vacuum-into";
  status: "incomplete" | "complete";
  errorCode?: string;
};

export type BackupInput = {
  databasePath: string;
  storageRoot: string;
  backupRoot: string;
  backupId?: string;
  cwd?: string;
  enforceEnvironment?: boolean;
};

export async function planLocalBackup(input: BackupInput) {
  if (input.enforceEnvironment !== false) assertLocalOperationsEnvironment();
  const databasePath = path.resolve(input.databasePath);
  const databaseInfo = await lstat(databasePath);
  if (!databaseInfo.isFile() || databaseInfo.isSymbolicLink()) throw new OperationSafetyError("unsafe_database_file");
  const storageFiles = await listRegularFiles(input.storageRoot);
  return {
    databaseSize: databaseInfo.size,
    storageFileCount: storageFiles.length,
    storageTotalBytes: storageFiles.reduce((sum, item) => sum + item.size, 0),
    excludedSensitivePatterns: [".env*", ".next", "node_modules", "*.log", ".git", "generated-client"],
    writesPerformed: false
  };
}

export async function createLocalBackup(input: BackupInput) {
  if (input.enforceEnvironment !== false) assertLocalOperationsEnvironment();
  const plan = await planLocalBackup(input);
  const backupId = input.backupId ?? createBackupId();
  if (!backupIdPattern.test(backupId)) throw new OperationSafetyError("invalid_backup_id");
  const backupRoot = path.resolve(input.backupRoot);
  const backupDir = resolveContainedPath(backupRoot, backupId);
  if (await fileExists(backupDir)) throw new OperationSafetyError("backup_already_exists");
  await mkdir(path.join(backupDir, "database"), { recursive: true });
  await mkdir(path.join(backupDir, "storage"), { recursive: true });

  const manifest: BackupManifest = {
    formatVersion: backupFormatVersion,
    createdAt: new Date().toISOString(),
    gitCommit: safeGitCommit(input.cwd ?? process.cwd()),
    applicationVersion: readApplicationVersion(input.cwd ?? process.cwd()),
    databaseEngine: "sqlite",
    databaseFilename: "database/app.db",
    databaseSize: 0,
    databaseChecksum: "",
    databaseJournalMode: "unknown",
    requiredTables: [],
    storageFileCount: 0,
    storageTotalBytes: 0,
    storageFiles: [],
    backupMode: "sqlite-vacuum-into",
    status: "incomplete"
  };
  await writeManifest(backupDir, manifest);

  try {
    const databaseTarget = resolveContainedPath(backupDir, manifest.databaseFilename);
    const snapshot = await createSqliteSnapshot(path.resolve(input.databasePath), databaseTarget);
    manifest.databaseSize = (await stat(databaseTarget)).size;
    manifest.databaseChecksum = await sha256File(databaseTarget);
    manifest.databaseJournalMode = snapshot.journalMode;
    manifest.requiredTables = snapshot.tables;

    const storageFiles = await listRegularFiles(input.storageRoot);
    for (const source of storageFiles) {
      const manifestPath = assertSafeRelativePath(`storage/${source.relativePath}`);
      const destination = resolveContainedPath(backupDir, manifestPath);
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(source.absolutePath, destination);
      manifest.storageFiles.push({ path: manifestPath, size: source.size, checksum: await sha256File(destination) });
    }
    manifest.storageFiles.sort((a, b) => a.path.localeCompare(b.path));
    manifest.storageFileCount = manifest.storageFiles.length;
    manifest.storageTotalBytes = manifest.storageFiles.reduce((sum, item) => sum + item.size, 0);
    manifest.status = "complete";
    await writeManifest(backupDir, manifest);
    await verifyLocalBackup(backupDir);
    return { backupId, backupDir, manifest, plan };
  } catch (error) {
    manifest.status = "incomplete";
    manifest.errorCode = sanitizeOperationError(error);
    await writeManifest(backupDir, manifest).catch(() => undefined);
    throw error;
  }
}

export async function verifyLocalBackup(backupDirInput: string) {
  const backupDir = path.resolve(backupDirInput);
  const rootInfo = await lstat(backupDir);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new OperationSafetyError("unsafe_backup_root");
  const manifest = await readBackupManifest(backupDir);
  validateManifest(manifest);

  const expectedFiles = new Set(["manifest.json", manifest.databaseFilename, ...manifest.storageFiles.map((item) => item.path)]);
  const actualFiles = await listRegularFiles(backupDir);
  for (const file of actualFiles) {
    if (!expectedFiles.has(file.relativePath)) throw new OperationSafetyError("unexpected_backup_file");
    assertNoSecretPath(file.relativePath);
  }
  if (actualFiles.length !== expectedFiles.size) throw new OperationSafetyError("missing_backup_file");

  const databasePath = resolveContainedPath(backupDir, manifest.databaseFilename);
  await assertExistingPathContained(backupDir, databasePath);
  if (await sha256File(databasePath) !== manifest.databaseChecksum) throw new OperationSafetyError("database_checksum_mismatch");
  if ((await stat(databasePath)).size !== manifest.databaseSize) throw new OperationSafetyError("database_size_mismatch");

  for (const item of manifest.storageFiles) {
    const target = resolveContainedPath(backupDir, item.path);
    await assertExistingPathContained(backupDir, target);
    const info = await stat(target);
    if (!info.isFile() || info.size !== item.size) throw new OperationSafetyError("storage_size_mismatch");
    if (await sha256File(target) !== item.checksum) throw new OperationSafetyError("storage_checksum_mismatch");
  }

  const sqlite = await inspectSqlite(databasePath);
  for (const table of manifest.requiredTables) {
    if (!sqlite.tables.includes(table)) throw new OperationSafetyError("required_table_missing");
  }
  return { manifest, sqliteIntegrity: sqlite.integrity, verifiedFiles: expectedFiles.size };
}

export async function readBackupManifest(backupDir: string) {
  const manifestPath = resolveContainedPath(backupDir, "manifest.json");
  await assertExistingPathContained(backupDir, manifestPath);
  const info = await stat(manifestPath);
  if (info.size > 5 * 1024 * 1024) throw new OperationSafetyError("manifest_too_large");
  try {
    return JSON.parse(await readFile(manifestPath, "utf8")) as BackupManifest;
  } catch {
    throw new OperationSafetyError("manifest_invalid");
  }
}

export async function findLatestCompleteBackup(backupRoot: string) {
  if (!(await fileExists(backupRoot))) return null;
  const entries = await readdir(backupRoot, { withFileTypes: true });
  const candidates: Array<{ backupDir: string; manifest: BackupManifest }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !backupIdPattern.test(entry.name)) continue;
    const backupDir = resolveContainedPath(backupRoot, entry.name);
    try {
      const manifest = await readBackupManifest(backupDir);
      if (manifest.status === "complete") candidates.push({ backupDir, manifest });
    } catch {
      // Invalid backup directories are reported by retention and health checks.
    }
  }
  return candidates.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt))[0] ?? null;
}

export async function inspectSqlite(databasePath: string) {
  const client = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(databasePath) } } });
  try {
    const integrityRows = await client.$queryRawUnsafe<Array<Record<string, string>>>("PRAGMA integrity_check");
    const modeRows = await client.$queryRawUnsafe<Array<Record<string, string>>>("PRAGMA journal_mode");
    const tableRows = await client.$queryRawUnsafe<Array<{ name: string }>>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const integrity = Object.values(integrityRows[0] ?? {})[0] ?? "unknown";
    if (integrity !== "ok") throw new OperationSafetyError("sqlite_integrity_failed");
    return {
      integrity,
      journalMode: Object.values(modeRows[0] ?? {})[0] ?? "unknown",
      tables: tableRows.map((row) => row.name)
    };
  } finally {
    await client.$disconnect();
  }
}

async function createSqliteSnapshot(sourcePath: string, targetPath: string) {
  if (await fileExists(targetPath)) throw new OperationSafetyError("snapshot_target_exists");
  const sourceInfo = await lstat(sourcePath);
  if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) throw new OperationSafetyError("unsafe_database_file");
  const source = await inspectSqlite(sourcePath);
  const client = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(sourcePath) } } });
  try {
    const escaped = targetPath.replace(/'/g, "''").replace(/\\/g, "/");
    await client.$executeRawUnsafe(`VACUUM INTO '${escaped}'`);
  } finally {
    await client.$disconnect();
  }
  const target = await inspectSqlite(targetPath);
  return { journalMode: source.journalMode, tables: target.tables };
}

async function listRegularFiles(rootInput: string) {
  const root = path.resolve(rootInput);
  if (!(await fileExists(root))) return [];
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new OperationSafetyError("unsafe_file_root");
  const files: Array<{ absolutePath: string; relativePath: string; size: number }> = [];
  await walk(root, root, files);
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

async function walk(root: string, current: string, output: Array<{ absolutePath: string; relativePath: string; size: number }>) {
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new OperationSafetyError("symlink_rejected");
    const absolutePath = path.join(current, entry.name);
    await assertExistingPathContained(root, absolutePath);
    if (entry.isDirectory()) {
      await walk(root, absolutePath, output);
    } else if (entry.isFile()) {
      const relativePath = assertSafeRelativePath(path.relative(root, absolutePath).split(path.sep).join("/"));
      output.push({ absolutePath, relativePath, size: (await stat(absolutePath)).size });
    } else {
      throw new OperationSafetyError("unsupported_file_type");
    }
  }
}

function validateManifest(manifest: BackupManifest) {
  if (!manifest || manifest.formatVersion !== backupFormatVersion || manifest.status !== "complete") throw new OperationSafetyError("backup_not_complete");
  if (manifest.databaseEngine !== "sqlite" || manifest.databaseFilename !== "database/app.db") throw new OperationSafetyError("manifest_invalid");
  if (!checksumPattern.test(manifest.databaseChecksum) || !Number.isSafeInteger(manifest.databaseSize) || manifest.databaseSize <= 0) {
    throw new OperationSafetyError("manifest_invalid");
  }
  if (!Array.isArray(manifest.storageFiles) || manifest.storageFileCount !== manifest.storageFiles.length) throw new OperationSafetyError("manifest_invalid");
  const paths = new Set<string>();
  for (const item of manifest.storageFiles) {
    const safe = assertSafeRelativePath(item.path);
    if (!safe.startsWith("storage/") || paths.has(safe) || !checksumPattern.test(item.checksum) || item.size < 0) {
      throw new OperationSafetyError("manifest_invalid");
    }
    assertNoSecretPath(safe);
    paths.add(safe);
  }
  if (manifest.storageTotalBytes !== manifest.storageFiles.reduce((sum, item) => sum + item.size, 0)) throw new OperationSafetyError("manifest_invalid");
  if (!Array.isArray(manifest.requiredTables) || manifest.requiredTables.some((table) => !isSafeSqlIdentifier(table))) {
    throw new OperationSafetyError("manifest_invalid");
  }
}

function assertNoSecretPath(relativePath: string) {
  const segments = relativePath.toLowerCase().split("/");
  if (segments.some((segment) => forbiddenSegments.has(segment) || segment.endsWith(".log"))) {
    throw new OperationSafetyError("sensitive_file_rejected");
  }
}

async function writeManifest(backupDir: string, manifest: BackupManifest) {
  const target = resolveContainedPath(backupDir, "manifest.json");
  const temporary = resolveContainedPath(backupDir, "manifest.tmp");
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "w" });
  await rename(temporary, target);
}

function createBackupId(date = new Date()) {
  return date.toISOString().replaceAll("-", "").replaceAll(":", "").replaceAll(".", "");
}

function safeGitCommit(cwd: string) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd, encoding: "utf8", windowsHide: true }).trim().slice(0, 40);
  } catch {
    return "unknown";
  }
}

function readApplicationVersion(cwd: string) {
  try {
    const parsed = JSON.parse(requireRead(path.join(cwd, "package.json"))) as { version?: string };
    return parsed.version?.slice(0, 40) || "unknown";
  } catch {
    return "unknown";
  }
}

function requireRead(filePath: string) {
  return readFileSync(filePath, "utf8");
}
