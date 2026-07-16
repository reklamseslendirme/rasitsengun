import { getRateLimitConfig } from "../lib/rate-limit/config";
import { rateLimitPolicies } from "../lib/rate-limit/policies";
import { rateLimitStatus } from "../lib/rate-limit/provider";

const status = rateLimitStatus(process.env);
const config = getRateLimitConfig(process.env);

console.log("Rate-limit dry-run check");
console.log("========================");
console.log(`Runtime: ${config.runtime}`);
console.log(`Requested provider: ${status.requestedProvider}`);
console.log(`Effective provider: ${status.effectiveProvider}`);
console.log(`Configured: ${status.configured}`);
console.log(`Distributed: ${status.distributed}`);
console.log(`Dry-run: ${status.dryRun}`);
console.log(`Trusted proxy: ${status.trustProxy}`);
console.log(`Hash secret configured: ${status.hashSecretConfigured}`);
console.log(`Production ready: ${status.productionReady}`);
console.log(`Distributed acceptance: ${status.distributedAcceptancePassed}`);
console.log(`Policies loaded: ${rateLimitPolicies.length}`);
console.log(`Status: ${status.productionReady ? "pass" : "blocked_or_configuration_required"}`);

if (status.issues.length) {
  console.log("Issues:");
  for (const issue of status.issues) console.log(`- ${issue}`);
}

console.log("No remote provider connection attempted.");
