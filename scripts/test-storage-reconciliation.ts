import assert from "node:assert/strict";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { reconcileLocalStorage, type ReconciliationDocument } from "../lib/operations/storage-reconciliation";
import { sha256File } from "../lib/operations/local-safety";
import { cleanupOperationsFixture, createOperationsFixture } from "./operations-test-fixture";

let assertions = 0;
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions += 1; };

async function main() {
  const fixture = await createOperationsFixture();
  try {
    const orphanKey = "documents/22222222-2222-4222-8222-222222222222.pdf";
    const zeroKey = "documents/33333333-3333-4333-8333-333333333333.pdf";
    await mkdir(path.join(fixture.storageRoot, "documents"), { recursive: true });
    await writeFile(path.join(fixture.storageRoot, ...orphanKey.split("/")), "orphan");
    await writeFile(path.join(fixture.storageRoot, ...zeroKey.split("/")), "");

    const documents: ReconciliationDocument[] = [
      { id: "valid", fileUrl: `/uploads/${fixture.storedKey}`, mimeType: "application/pdf", size: 39, isActive: true },
      { id: "duplicate", fileUrl: `/uploads/${fixture.storedKey}`, mimeType: "image/png", size: 1, isActive: false },
      { id: "missing", fileUrl: "/uploads/documents/44444444-4444-4444-8444-444444444444.pdf", mimeType: "application/pdf", size: 10, isActive: true },
      { id: "zero", fileUrl: `/uploads/${zeroKey}`, mimeType: "application/pdf", size: 0, isActive: true },
      { id: "unsafe", fileUrl: "/uploads/../secret.pdf", mimeType: "application/pdf", size: 1, isActive: true }
    ];
    const before = await snapshot(fixture.storageRoot);
    const report = await reconcileLocalStorage({ storageRoot: fixture.storageRoot, documents });
    const after = await snapshot(fixture.storageRoot);

    check(report.writesPerformed === false, "Reconciliation must be read-only.");
    check(report.counts.metadata_missing_file === 1, "Missing physical file must be reported.");
    check(report.counts.physical_orphan === 1, "Orphan physical file must be reported.");
    check(report.counts.zero_byte_file === 1, "Zero-byte file must be reported.");
    check(report.counts.unsafe_metadata_path === 1, "Unsafe storage path must be reported.");
    check(report.counts.duplicate_storage_key === 1, "Duplicate metadata key must be reported.");
    check((report.counts.size_mismatch ?? 0) >= 1, "Size mismatch must be reported.");
    check(report.counts.mime_extension_mismatch === 1, "MIME/extension mismatch must be reported.");
    check(report.counts.inactive_document_file === 1, "Inactive document file must be reported.");
    check(JSON.stringify(before) === JSON.stringify(after), "Reconciliation must not modify storage files.");
    check(!JSON.stringify(report).includes("secret.pdf"), "Report must not expose file names.");

    console.log(`Storage reconciliation tests passed (${assertions} scenarios).`);
  } finally {
    await cleanupOperationsFixture(fixture.root);
  }
}

async function snapshot(root: string) {
  const result: Array<{ file: string; checksum: string }> = [];
  async function walk(current: string) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(absolute);
      else result.push({ file: path.relative(root, absolute).split(path.sep).join("/"), checksum: await sha256File(absolute) });
    }
  }
  await walk(root);
  return result.sort((a, b) => a.file.localeCompare(b.file));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Storage reconciliation tests failed.");
  process.exitCode = 1;
});
