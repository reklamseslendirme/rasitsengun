import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { readBackupManifest, verifyLocalBackup } from "@/lib/operations/backup";
import {
  assertExistingPathContained,
  assertLocalOperationsEnvironment,
  fileExists,
  isSafeSqlIdentifier,
  OperationSafetyError,
  resolveContainedPath,
  sqliteDatasourceUrl
} from "@/lib/operations/local-safety";

export async function rehearseLocalRestore(input: {
  backupDir: string;
  operationStateRoot?: string;
  enforceEnvironment?: boolean;
}) {
  if (input.enforceEnvironment !== false) assertLocalOperationsEnvironment();
  const sourceDir = path.resolve(input.backupDir);
  const verification = await verifyLocalBackup(sourceDir);
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rasit-restore-rehearsal-"));
  const activeDatabaseBefore = process.env.DATABASE_URL ?? null;
  let tableCounts: Record<string, number> = {};
  let completed = false;
  try {
    await copyVerifiedBackup(sourceDir, tempRoot, verification.manifest);
    const rehearsed = await verifyLocalBackup(tempRoot);
    const databasePath = resolveContainedPath(tempRoot, rehearsed.manifest.databaseFilename);
    tableCounts = await countTables(databasePath, rehearsed.manifest.requiredTables);
    completed = true;
  } finally {
    await removeDisposableRoot(tempRoot);
  }

  if (process.env.DATABASE_URL !== activeDatabaseBefore) throw new OperationSafetyError("active_database_changed");
  const state = {
    formatVersion: "1",
    status: completed ? "success" : "failed",
    completedAt: new Date().toISOString(),
    backupId: path.basename(sourceDir),
    tableCounts,
    tempCleaned: !(await fileExists(tempRoot))
  };
  if (input.operationStateRoot) await writeRestoreState(input.operationStateRoot, state);
  return state;
}

export async function withDisposableLocalRestore<T>(
  input: { backupDir: string; enforceEnvironment?: boolean },
  run: (context: { root: string; databasePath: string; storageRoot: string; backupId: string }) => Promise<T>
) {
  if (input.enforceEnvironment !== false) assertLocalOperationsEnvironment();
  const sourceDir = path.resolve(input.backupDir);
  const verification = await verifyLocalBackup(sourceDir);
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "rasit-restore-rehearsal-"));
  const activeDatabaseBefore = process.env.DATABASE_URL ?? null;
  let result: T;
  try {
    await copyVerifiedBackup(sourceDir, tempRoot, verification.manifest);
    const rehearsed = await verifyLocalBackup(tempRoot);
    result = await run({
      root: tempRoot,
      databasePath: resolveContainedPath(tempRoot, rehearsed.manifest.databaseFilename),
      storageRoot: resolveContainedPath(tempRoot, "storage"),
      backupId: path.basename(sourceDir)
    });
  } finally {
    await removeDisposableRoot(tempRoot);
  }
  if (process.env.DATABASE_URL !== activeDatabaseBefore) throw new OperationSafetyError("active_database_changed");
  if (await fileExists(tempRoot)) throw new OperationSafetyError("restore_temp_cleanup_failed");
  return { result, tempCleaned: true, backupId: path.basename(sourceDir) };
}

export async function readLastRestoreRehearsal(operationStateRoot: string) {
  const filePath = resolveContainedPath(operationStateRoot, "last-restore-rehearsal.json");
  if (!(await fileExists(filePath))) return null;
  await assertExistingPathContained(operationStateRoot, filePath);
  try {
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    if (parsed.formatVersion !== "1" || !["success", "failed"].includes(String(parsed.status))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function resolveBackupDirectory(backupRoot: string, backupId?: string) {
  if (!backupId || !/^\d{8}T\d{9}Z$/.test(backupId)) throw new OperationSafetyError("backup_id_required");
  const target = resolveContainedPath(backupRoot, backupId);
  if (!(await fileExists(target))) throw new OperationSafetyError("backup_not_found");
  return target;
}

async function copyVerifiedBackup(sourceDir: string, targetDir: string, manifest: Awaited<ReturnType<typeof readBackupManifest>>) {
  const paths = ["manifest.json", manifest.databaseFilename, ...manifest.storageFiles.map((item) => item.path)];
  for (const relativePath of paths) {
    const source = resolveContainedPath(sourceDir, relativePath);
    await assertExistingPathContained(sourceDir, source);
    const sourceInfo = await lstat(source);
    if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) throw new OperationSafetyError("symlink_rejected");
    const target = resolveContainedPath(targetDir, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(source, target);
  }
}

async function countTables(databasePath: string, tables: string[]) {
  const client = new PrismaClient({ datasources: { db: { url: sqliteDatasourceUrl(databasePath) } } });
  try {
    const result: Record<string, number> = {};
    for (const table of tables.slice(0, 50)) {
      if (!isSafeSqlIdentifier(table)) throw new OperationSafetyError("unsafe_table_name");
      const rows = await client.$queryRawUnsafe<Array<{ count: bigint | number }>>(`SELECT COUNT(*) AS count FROM "${table}"`);
      result[table] = Number(rows[0]?.count ?? 0);
    }
    return result;
  } finally {
    await client.$disconnect();
  }
}

async function writeRestoreState(operationStateRoot: string, state: Record<string, unknown>) {
  await mkdir(operationStateRoot, { recursive: true });
  const target = resolveContainedPath(operationStateRoot, "last-restore-rehearsal.json");
  await writeFile(target, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

async function removeDisposableRoot(tempRoot: string) {
  const resolvedTemp = path.resolve(os.tmpdir());
  const resolvedTarget = path.resolve(tempRoot);
  const relative = path.relative(resolvedTemp, resolvedTarget);
  if (!relative.startsWith("rasit-restore-rehearsal-") || relative.includes(path.sep + "..") || path.isAbsolute(relative)) {
    throw new OperationSafetyError("unsafe_temp_cleanup");
  }
  const info = await stat(resolvedTarget).catch(() => null);
  if (info?.isDirectory()) await rm(resolvedTarget, { recursive: true, force: true });
}
