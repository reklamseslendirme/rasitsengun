import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { access, lstat, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

const managedRuntimeKeys = ["VERCEL", "NETLIFY", "CF_PAGES", "RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME"] as const;

export function assertLocalOperationsEnvironment(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === "production" || managedRuntimeKeys.some((key) => Boolean(env[key]))) {
    throw new OperationSafetyError("production_environment_rejected");
  }
  const provider = (env.STORAGE_PROVIDER ?? "LOCAL").trim().toUpperCase();
  if (provider !== "LOCAL") throw new OperationSafetyError("non_local_storage_rejected");
}

export function resolveActiveSqlitePath(input: {
  cwd?: string;
  databaseUrl?: string;
  schemaPath?: string;
} = {}) {
  const cwd = input.cwd ?? process.cwd();
  const databaseUrl = input.databaseUrl ?? readEnvValue("DATABASE_URL", cwd) ?? "file:./dev.db";
  if (!databaseUrl.startsWith("file:")) throw new OperationSafetyError("remote_database_rejected");
  const raw = databaseUrl.slice(5).split("?")[0];
  if (!raw || raw.startsWith("//")) throw new OperationSafetyError("invalid_database_path");
  const schemaDir = path.dirname(path.resolve(cwd, input.schemaPath ?? "prisma/schema.prisma"));
  const databasePath = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(schemaDir, raw);
  return databasePath;
}

export function defaultOperationPaths(cwd = process.cwd()) {
  return {
    databasePath: resolveActiveSqlitePath({ cwd }),
    storageRoot: path.resolve(cwd, "public/uploads"),
    backupRoot: path.resolve(cwd, "var/backups"),
    operationStateRoot: path.resolve(cwd, "var/operations")
  };
}

export function assertSafeRelativePath(value: string) {
  if (!value || value.length > 500 || path.isAbsolute(value) || value.startsWith("//") || value.startsWith("\\\\")) {
    throw new OperationSafetyError("unsafe_relative_path");
  }
  if (value.includes("\\") || value.includes(":") || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new OperationSafetyError("unsafe_relative_path");
  }
  const normalized = path.posix.normalize(value);
  if (normalized !== value || normalized === ".." || normalized.startsWith("../")) {
    throw new OperationSafetyError("unsafe_relative_path");
  }
  return normalized;
}

export function resolveContainedPath(root: string, relativePath: string) {
  const safe = assertSafeRelativePath(relativePath);
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, ...safe.split("/"));
  const relative = path.relative(resolvedRoot, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new OperationSafetyError("path_escape_rejected");
  return target;
}

export async function assertExistingPathContained(root: string, target: string) {
  const lexicalRoot = path.resolve(root);
  const lexicalTarget = path.resolve(target);
  const lexicalRelative = path.relative(lexicalRoot, lexicalTarget);
  if (lexicalRelative.startsWith("..") || path.isAbsolute(lexicalRelative)) throw new OperationSafetyError("path_escape_rejected");
  let current = lexicalRoot;
  const rootInfo = await lstat(current);
  if (rootInfo.isSymbolicLink()) throw new OperationSafetyError("symlink_rejected");
  const segments = lexicalRelative ? lexicalRelative.split(path.sep) : [];
  for (const segment of segments) {
    current = path.join(current, segment);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new OperationSafetyError("symlink_rejected");
  }
  const resolvedRoot = await realpath(lexicalRoot);
  const resolvedTarget = await realpath(lexicalTarget);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new OperationSafetyError("symlink_escape_rejected");
}

export async function sha256File(filePath: string) {
  const data = await readFile(filePath);
  return createHash("sha256").update(data).digest("hex");
}

export async function fileExists(filePath: string) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function fileSize(filePath: string) {
  return (await stat(filePath)).size;
}

export function sqliteDatasourceUrl(databasePath: string) {
  return `file:${path.resolve(databasePath).replace(/\\/g, "/")}`;
}

export function isSafeSqlIdentifier(value: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

export function sanitizeOperationError(error: unknown) {
  return error instanceof OperationSafetyError ? error.code : "operation_failed";
}

export class OperationSafetyError extends Error {
  constructor(public readonly code: string) {
    super("Local operation safety check failed.");
    this.name = "OperationSafetyError";
  }
}

function readEnvValue(name: string, cwd: string) {
  const direct = process.env[name]?.trim();
  if (direct) return direct;
  try {
    const content = requireRead(path.join(cwd, ".env"));
    const line = content.split(/\r?\n/).find((item) => new RegExp(`^\\s*${name}\\s*=`).test(item));
    return line?.split("=").slice(1).join("=").trim().replace(/^['"]|['"]$/g, "");
  } catch {
    return undefined;
  }
}

function requireRead(filePath: string) {
  return readFileSync(filePath, "utf8");
}
