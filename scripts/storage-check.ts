import { classifyRuntimeEnvironment } from "../lib/config/runtime-environment";
import { storageRuntimeStatus } from "../lib/storage/config";

const status = storageRuntimeStatus(process.env);
const runtime = classifyRuntimeEnvironment(process.env);
const productionLike = runtime === "production" || runtime === "staging";
const issues: string[] = [];

if (productionLike && status.provider === "LOCAL") issues.push("local_storage_not_allowed");
if (productionLike && status.publicBucket) issues.push("public_bucket_blocked");
if (status.provider === "S3" && !status.configured) issues.push("s3_configuration_incomplete");
if (productionLike && !status.disposableAcceptancePassed) issues.push("disposable_acceptance_missing");
if (runtime === "staging" && !status.stagingAcceptancePassed) issues.push("staging_storage_acceptance_missing");
if (productionLike && !status.privateAccessExpected) issues.push("private_bucket_required");

console.log("Storage configuration dry-run check");
console.log("===================================");
console.log(`Runtime: ${runtime}`);
console.log(`Provider: ${status.provider}`);
console.log(`Configured: ${status.configured}`);
console.log(`Private access expected: ${status.privateAccessExpected}`);
console.log(`Public bucket flag: ${status.publicBucket ? "blocked" : "false"}`);
console.log(`Delete capability expected: ${status.deleteCapabilityExpected}`);
console.log(`Reconciliation capability expected: ${status.reconciliationCapabilityExpected}`);
console.log(`Disposable MinIO acceptance: ${status.disposableAcceptancePassed}`);
console.log(`Real staging storage acceptance: ${status.stagingAcceptancePassed}`);
console.log(`Status: ${issues.length ? "blocked_or_configuration_required" : "pass"}`);
if (issues.length) {
  console.log("Issues:");
  for (const issue of issues) console.log(`- ${issue}`);
}
console.log("No remote storage connection attempted. Endpoint, bucket and credentials were not printed.");
