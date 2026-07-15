import assert from "node:assert/strict";
import path from "node:path";
import { assertPathInside, assertStorageKey, buildStorageObjectName, safeContentDisposition, validateUploadFile } from "../lib/storage/file-safety";

let assertions = 0;
const check = (condition: unknown, message: string) => {
  assert.ok(condition, message);
  assertions += 1;
};

async function main() {
  const validPdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])], "dava.pdf", { type: "application/pdf" });
  await validateUploadFile(validPdf);
  assertions += 1;

  await assert.rejects(() => validateUploadFile(new File(["plain text"], "fake.pdf", { type: "application/pdf" })), /uyusmuyor/i);
  assertions += 1;
  await assert.rejects(() => validateUploadFile(new File(["x"], "test.exe", { type: "application/x-msdownload" })), /Desteklenmeyen/i);
  assertions += 1;
  await assert.rejects(() => validateUploadFile(new File([], "empty.pdf", { type: "application/pdf" })), /Bos dosya/i);
  assertions += 1;
  await assert.rejects(() => validateUploadFile(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.pdf", { type: "application/pdf" })), /boyutu/i);
  assertions += 1;

  const objectName = buildStorageObjectName(new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "../../secret.exe", { type: "application/pdf" }), "../../client-documents");
  check(objectName.folder === "client-documents", "Folder traversal must be sanitized.");
  check(objectName.key.startsWith("client-documents/") && objectName.storedName.endsWith(".pdf"), "Storage key must use server UUID and MIME extension.");
  check(!objectName.key.includes("secret") && !objectName.key.includes(".."), "User file name must not override storage key.");
  check(objectName.displayName === "secret.exe", "Display name must be reduced to a safe leaf name.");
  assert.doesNotThrow(() => assertStorageKey(objectName.key));
  assertions += 1;
  const prefixedObject = buildStorageObjectName(validPdf, "documents", "rasit-sengun/staging");
  check(prefixedObject.key.startsWith("rasit-sengun/staging/documents/"), "Configured key prefix must be preserved.");
  assert.doesNotThrow(() => assertStorageKey(prefixedObject.key));
  assertions += 1;
  assert.throws(() => buildStorageObjectName(validPdf, "documents", "../escape"), /prefix/i);
  assertions += 1;
  assert.throws(() => assertStorageKey("../../secret.pdf"), /storage/i);
  assertions += 1;

  const root = path.resolve("storage-root");
  assert.doesNotThrow(() => assertPathInside(root, path.join(root, "documents", "safe.pdf")));
  assertions += 1;
  assert.throws(() => assertPathInside(root, path.resolve(root, "..", "secret.pdf")), /Gecersiz/i);
  assertions += 1;

  const disposition = safeContentDisposition("dava\r\nX-Evil: yes.pdf");
  check(!disposition.includes("\r") && !disposition.includes("\n"), "Download filename must prevent header injection.");
  check(disposition.includes("filename*=UTF-8''"), "Download filename should include UTF-8 encoding.");

  console.log(`Storage security tests passed (${assertions} scenarios).`);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Storage security tests failed.");
  process.exitCode = 1;
});
