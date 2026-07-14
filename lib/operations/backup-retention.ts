import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { readBackupManifest, type BackupManifest } from "@/lib/operations/backup";
import { fileExists, resolveContainedPath } from "@/lib/operations/local-safety";

export async function planBackupRetention(backupRoot: string, now = new Date()) {
  if (!(await fileExists(backupRoot))) return emptyPlan();
  const entries = await readdir(backupRoot, { withFileTypes: true });
  const valid: BackupInfo[] = [];
  const incomplete: BackupInfo[] = [];
  const corrupt: Array<{ backupId: string; bytes: number }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !/^\d{8}T\d{9}Z$/.test(entry.name)) continue;
    const backupDir = resolveContainedPath(backupRoot, entry.name);
    const bytes = await directoryBytes(backupDir).catch(() => 0);
    try {
      const manifest = await readBackupManifest(backupDir);
      const item = { backupId: entry.name, backupDir, manifest, bytes };
      if (manifest.status === "complete" && !Number.isNaN(new Date(manifest.createdAt).getTime())) valid.push(item);
      else incomplete.push(item);
    } catch {
      corrupt.push({ backupId: entry.name, bytes });
    }
  }

  valid.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
  const keep = new Set<string>();
  keepBuckets(valid, keep, (date) => date.toISOString().slice(0, 10), 7, now);
  keepBuckets(valid, keep, isoWeekKey, 4, now);
  keepBuckets(valid, keep, (date) => date.toISOString().slice(0, 7), 6, now);
  const retained = valid.filter((item) => keep.has(item.backupId));
  const deletionCandidates = valid.filter((item) => !keep.has(item.backupId));

  return {
    retained: retained.map(publicInfo),
    deletionCandidates: deletionCandidates.map(publicInfo),
    incomplete: incomplete.map(publicInfo),
    corrupt,
    totalBytes: [...valid, ...incomplete].reduce((sum, item) => sum + item.bytes, 0) + corrupt.reduce((sum, item) => sum + item.bytes, 0),
    reclaimableBytes: deletionCandidates.reduce((sum, item) => sum + item.bytes, 0),
    writesPerformed: false
  };
}

type BackupInfo = { backupId: string; backupDir: string; manifest: BackupManifest; bytes: number };

function keepBuckets(
  backups: BackupInfo[],
  keep: Set<string>,
  keyForDate: (date: Date) => string,
  limit: number,
  now: Date
) {
  const keys = new Set<string>();
  for (const backup of backups) {
    const date = new Date(backup.manifest.createdAt);
    if (date.getTime() > now.getTime() || keys.has(keyForDate(date))) continue;
    if (keys.size >= limit) break;
    keys.add(keyForDate(date));
    keep.add(backup.backupId);
  }
}

function isoWeekKey(date: Date) {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((copy.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${copy.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function publicInfo(item: BackupInfo) {
  return { backupId: item.backupId, createdAt: item.manifest.createdAt, bytes: item.bytes };
}

async function directoryBytes(root: string): Promise<number> {
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) return 0;
  let total = 0;
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(target);
    else if (entry.isFile()) total += (await stat(target)).size;
  }
  return total;
}

function emptyPlan() {
  return { retained: [], deletionCandidates: [], incomplete: [], corrupt: [], totalBytes: 0, reclaimableBytes: 0, writesPerformed: false };
}
