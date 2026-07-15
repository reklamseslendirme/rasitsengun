import { createRequire } from "node:module";

type ModuleLoader = {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

async function main() {
  const { classifyRuntimeEnvironment } = await import("../lib/config/runtime-environment");
  const { getMailProviderStatus } = await import("../lib/mail/config");
  const { createPrivateBetaReleaseGate } = await import("../lib/config/release-gate");
  const runtime = classifyRuntimeEnvironment(process.env);
  const status = getMailProviderStatus(process.env);
  const gate = createPrivateBetaReleaseGate(process.env);
  const issues: string[] = [];

  if ((runtime === "production" || runtime === "staging") && status.effectiveProvider === "MOCK") issues.push("mock_provider_not_allowed_for_real_release");
  if ((runtime === "production" || runtime === "staging") && !status.mailTlsRequired) issues.push("smtp_tls_required");
  if (runtime === "staging" && status.recipientGuard !== "configured") issues.push("staging_recipient_allowlist_required");
  if (status.requestedProvider === "SMTP" && !status.smtpConfigured) issues.push("smtp_configuration_incomplete");
  if (Object.keys(process.env).some((key) => key.startsWith("NEXT_PUBLIC_") && /(SMTP|MAIL|PASSWORD|SECRET|KEY)/i.test(key))) issues.push("public_mail_secret_env_risk");

  console.log("Mail provider dry-run check");
  console.log("===========================");
  console.log(`Runtime: ${runtime}`);
  console.log(`Requested provider: ${status.requestedProvider}`);
  console.log(`Effective provider: ${status.effectiveProvider}`);
  console.log(`SMTP configured: ${status.smtpConfigured}`);
  console.log(`SMTP auth configured: ${status.smtpAuthConfigured}`);
  console.log(`TLS required: ${status.mailTlsRequired}`);
  console.log(`Recipient guard: ${status.recipientGuard}`);
  console.log(`Disposable Mailpit acceptance: ${status.disposableAcceptancePassed}`);
  console.log(`Release gate mail status: ${gate.items.find((item) => item.area === "Mail")?.status ?? "unknown"}`);
  console.log(`Status: ${issues.length ? "blocked_or_configuration_required" : "pass"}`);
  if (issues.length) {
    console.log("Issues:");
    for (const issue of issues) console.log(`- ${issue}`);
  }
  console.log("No remote SMTP connection attempted. Host, username, password, sender, recipient and allowlist were not printed.");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Mail check failed.");
  process.exitCode = 1;
});
