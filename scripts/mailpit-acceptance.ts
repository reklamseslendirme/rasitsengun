import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { operationEventTypes } from "../lib/observability/events";
import { MemoryObservabilityProvider } from "../lib/observability/providers";
import { setObservabilityProviderForTesting } from "../lib/observability/reporter";

type ModuleLoader = {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as ModuleLoader;
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

const execFile = promisify(execFileCallback);
const mode = process.argv[2] ?? "acceptance";
const image = "axllent/mailpit:latest";
const suffix = randomUUID().slice(0, 8);
const containerName = `rasit-mailpit-${suffix}`;
const allowedTo = "allowed@example.test";
const allowedCc = "cc@example.test";
const allowedBcc = "bcc@example.test";

let assertions = 0;

function check(condition: unknown, message: string) {
  assert.ok(condition, message);
  assertions += 1;
}

async function main() {
  if (!["mailpit", "security", "outage", "integration", "acceptance"].includes(mode)) {
    throw new Error(`Unknown mail acceptance mode: ${mode}`);
  }

  const previousEnv = { ...process.env };
  const observability = new MemoryObservabilityProvider();
  setObservabilityProviderForTesting(observability);

  try {
    if (mode === "integration") {
      await verifyIntegrationAndReadiness(observability);
      printSummary({ mode, image, disposablePorts: null, assertions, events: observability.events.length });
      return;
    }

    const ports = { smtp: await freePort(), api: await freePort() };
    const apiBase = `http://127.0.0.1:${ports.api}`;
    assertLocalEndpoint(apiBase);
    await startMailpit(ports);
    await waitForMailpit(apiBase);
    setMailpitEnv(ports.smtp);

    const summary: Record<string, unknown> = { mode, image, disposablePorts: ports };
    if (mode === "mailpit" || mode === "acceptance") Object.assign(summary, await verifyDisposableSmtp(apiBase, observability));
    if (mode === "security" || mode === "acceptance") Object.assign(summary, await verifyMailSecurity(apiBase, observability));
    if (mode === "outage" || mode === "acceptance") Object.assign(summary, await verifyOutage(observability));
    if (mode === "acceptance") Object.assign(summary, await verifyIntegrationAndReadiness(observability));
    printSummary({ ...summary, assertions, events: observability.events.length });
  } finally {
    setObservabilityProviderForTesting(null);
    restoreEnv(previousEnv);
    await cleanup();
  }
}

async function verifyDisposableSmtp(apiBase: string, observability: MemoryObservabilityProvider) {
  const { createMailProvider } = await import("../lib/mail/provider");
  const provider = createMailProvider();
  const test = await provider.testConnection();
  check(test.ok && test.provider === "SMTP", "SMTP provider must connect to disposable Mailpit.");

  const before = await messageCount(apiBase);
  const plain = await provider.sendMail({
    to: allowedTo,
    subject: "Plain text kabul bildirimi",
    text: "Merhaba, Türkçe karakterler korunmalı. Request mail-plain-001.",
    replyTo: "reply@example.test",
    correlationId: "mail-plain-001"
  });
  check(Boolean(plain.messageId) && !String(plain.messageId).includes(allowedTo), "Message-ID must exist and not include recipient.");

  await provider.sendMail({
    to: allowedTo,
    subject: "HTML kabul bildirimi",
    text: "Text fallback mevcut. Güvenli link: https://example.test/randevu",
    html: "<p>Text fallback mevcut.</p><a href=\"https://example.test/randevu\">Randevu</a>",
    replyTo: "reply@example.test",
    correlationId: "mail-html-001"
  });

  const messages = await messagesWithDetails(apiBase);
  check(messages.length === before + 2, "Two accepted sends must create exactly two Mailpit messages.");
  const serialized = JSON.stringify(messages);
  check(serialized.includes("Plain text kabul bildirimi"), "Plain text subject must arrive.");
  check(serialized.includes("HTML kabul bildirimi"), "HTML subject must arrive.");
  check(serialized.includes("Türkçe") || serialized.includes("TÃ¼rkÃ§e"), "Turkish characters must arrive.");
  check(serialized.includes("reply@example.test"), "Reply-To must arrive.");
  check(!serialized.includes("Bcc:"), "Unexpected BCC header must not be visible.");
  check(observability.events.some((event) => event.eventType === operationEventTypes.mailSendSucceeded), "Mail success observability event must be emitted.");
  check(!JSON.stringify(observability.events).includes(allowedTo), "Observability events must not expose full recipient.");
  return { smtpConnection: true, acceptedMessages: 2, textHtmlAccepted: true, replyToAccepted: true };
}

async function verifyMailSecurity(apiBase: string, observability: MemoryObservabilityProvider) {
  const { createMailProvider } = await import("../lib/mail/provider");
  const { readSmtpMailConfig } = await import("../lib/mail/config");
  const provider = createMailProvider();
  const before = await messageCount(apiBase);

  await provider.sendMail({
    to: "ALLOWED@example.test",
    cc: [allowedCc],
    bcc: [allowedBcc],
    subject: "Allowlist case normalization",
    text: "Case-insensitive allowlist kabulü.",
    correlationId: "mail-allowlist-001"
  });
  check(await messageCount(apiBase) === before + 1, "Allowlisted TO/CC/BCC must be accepted.");

  await assert.rejects(() => provider.sendMail({ to: "outside@example.invalid", subject: "Blocked", text: "blocked", correlationId: "mail-blocked-001" }), /allowlist|outside/i);
  await assert.rejects(() => provider.sendMail({ to: allowedTo, cc: ["outside@example.invalid"], subject: "Blocked cc", text: "blocked", correlationId: "mail-blocked-cc" }), /allowlist|outside/i);
  await assert.rejects(() => provider.sendMail({ to: allowedTo, bcc: ["outside@example.invalid"], subject: "Blocked bcc", text: "blocked", correlationId: "mail-blocked-bcc" }), /allowlist|outside/i);
  check(await messageCount(apiBase) === before + 1, "Blocked recipients must not reach Mailpit.");

  const rejectedInputs = [
    { to: "evil@example.test\r\nBcc: x@example.test", subject: "Bad", text: "bad" },
    { to: allowedTo, replyTo: "reply@example.test\r\nX: y", subject: "Bad", text: "bad" },
    { to: allowedTo, subject: "Bad\r\nX-Injected: yes", text: "bad" },
    { to: "first@example.test,second@example.test", subject: "Bad", text: "bad" },
    { to: `${"a".repeat(250)}@example.test`, subject: "Bad", text: "bad" }
  ];
  for (const input of rejectedInputs) await assert.rejects(() => provider.sendMail({ ...input, correlationId: "mail-invalid" }), /Invalid|allowlist/i);
  const snapshot = { ...process.env };
  try {
    process.env.MAIL_FROM_NAME = "Sender\r\nX-Bad: yes";
    assert.throws(() => readSmtpMailConfig(), /Invalid/);
    process.env.MAIL_FROM_NAME = "Safe Sender";
    process.env.MAIL_FROM_ADDRESS = "sender@example.test\r\nX-Bad: yes";
    assert.throws(() => readSmtpMailConfig(), /Invalid/);
  } finally {
    restoreEnv(snapshot);
  }
  check(await messageCount(apiBase) === before + 1, "Header injection attempts must not create messages.");
  check(observability.events.some((event) => event.eventType === operationEventTypes.mailRecipientBlocked), "Recipient blocked event must be emitted.");
  check(observability.events.some((event) => event.eventType === operationEventTypes.mailInvalidHeader), "Invalid header event must be emitted.");
  const eventText = JSON.stringify(observability.events);
  check(!eventText.includes("outside@example.invalid"), "Blocked recipient must be redacted from events.");
  check(!eventText.includes("X-Bad"), "Header injection payload must not be logged.");

  const { leadNotificationTemplate } = await import("../lib/mail/templates");
  const templated = leadNotificationTemplate({
    eventId: "template-security",
    to: allowedTo,
    replyTo: "reply@example.test",
    payload: { fullName: "<script>alert(1)</script>", category: "<img src=x onerror=alert(1)>", leadScore: 4 }
  });
  check(Boolean(templated.text) && Boolean(templated.html), "Templates must include text fallback and HTML.");
  check(!templated.html?.includes("<script") && !templated.html?.includes("<img") && !templated.html?.includes("<iframe"), "Template HTML must escape user input.");
  check(!templated.text.includes("DATABASE_URL") && !templated.html?.includes("DATABASE_URL"), "Templates must not include secrets.");

  const emptyGuardSnapshot = { ...process.env };
  try {
    process.env.APP_ENV = "staging";
    process.env.MAIL_RECIPIENT_ALLOWLIST = "";
    await assert.rejects(() => createMailProvider().sendMail({ to: allowedTo, subject: "No allowlist", text: "blocked" }), /allowlist/i);
    process.env.MAIL_RECIPIENT_ALLOWLIST = "*";
    await assert.rejects(() => createMailProvider().sendMail({ to: allowedTo, subject: "Wildcard", text: "blocked" }), /allowlist/i);
  } finally {
    restoreEnv(emptyGuardSnapshot);
  }

  return { allowlistAccepted: true, allowlistBlocked: true, headerInjectionBlocked: true, templateEscaping: true };
}

async function verifyOutage(observability: MemoryObservabilityProvider) {
  const { createMailProvider } = await import("../lib/mail/provider");
  const badPort = await freePort();
  const snapshot = { ...process.env };
  try {
    setMailpitEnv(badPort);
    process.env.SMTP_TIMEOUT_MS = "600";
    const startedAt = Date.now();
    await assert.rejects(() => createMailProvider().sendMail({
      to: allowedTo,
      subject: "Outage",
      text: "Connection refused should fail quickly.",
      correlationId: "mail-outage-001"
    }), /ECONNREFUSED|connect|timeout|refused/i);
    check(Date.now() - startedAt < 5_000, "SMTP outage must not hang indefinitely.");
  } finally {
    restoreEnv(snapshot);
  }
  check(observability.events.some((event) =>
    event.eventType === operationEventTypes.mailProviderUnavailable ||
    event.eventType === operationEventTypes.mailSendFailed ||
    event.eventType === operationEventTypes.mailTimeout
  ), "Outage must emit a safe mail failure event.");
  check(!JSON.stringify(observability.events).includes("127.0.0.1:"), "Events must not expose SMTP host or port.");
  return { outageTimeoutSafe: true, retryBehavior: "bounded retry is not enabled; IntegrationEvent retry state is preserved for future worker" };
}

async function verifyIntegrationAndReadiness(observability: MemoryObservabilityProvider) {
  const { MockMailProvider } = await import("../lib/mail/mock-provider");
  const { parseRecipientAllowlist, isAllowedRecipient } = await import("../lib/mail/validation");
  const { createReadinessSummary } = await import("../lib/operations/readiness-summary");
  const { createPrivateBetaReleaseGate } = await import("../lib/config/release-gate");
  const { evaluateAlertRules, alertRules } = await import("../lib/observability/alert-rules");

  await new MockMailProvider().sendMail({ to: allowedTo, subject: "Mock", text: "Mock send", correlationId: "mail-mock-001" });
  check(observability.events.some((event) => event.eventType === operationEventTypes.mailSendSucceeded), "Mock provider must keep existing behavior.");
  const guard = parseRecipientAllowlist("@example.test", "staging");
  check(isAllowedRecipient("person+tag@example.test", guard.entries), "Plus-addresses must inherit domain allowlist behavior.");

  const env = {
    APP_ENV: "staging",
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://user:secret@db.example.test/app",
    MAIL_PROVIDER: "SMTP",
    SMTP_HOST: "smtp.example.test",
    SMTP_PORT: "587",
    SMTP_REQUIRE_TLS: "true",
    MAIL_FROM_ADDRESS: "sender@example.test",
    MAIL_RECIPIENT_ALLOWLIST: "@example.test",
    MAIL_DISPOSABLE_ACCEPTANCE_PASSED: "true"
  };
  const ready = createReadinessSummary(env);
  const readyText = JSON.stringify(ready);
  check(ready.checks.mailProvider === "SMTP", "Readiness must expose aggregate mail provider.");
  check(ready.checks.mailRecipientGuard === "configured", "Readiness must expose aggregate recipient guard status.");
  check(!readyText.includes("smtp.example.test") && !readyText.includes("sender@example.test") && !readyText.includes("@example.test"), "Readiness must not expose host, sender or allowlist.");

  const gate = createPrivateBetaReleaseGate(env);
  const mailGate = gate.items.find((item) => item.area === "Mail");
  check(mailGate?.status === "ready_with_configuration", "Disposable acceptance must be ready_with_configuration, not pass.");

  const evaluations = evaluateAlertRules([
    safeEvent(operationEventTypes.mailProviderUnavailable),
    safeEvent(operationEventTypes.mailRecipientBlocked),
    safeEvent(operationEventTypes.mailInvalidHeader),
    safeEvent(operationEventTypes.mailRetryExhausted)
  ], alertRules, new Date());
  check(evaluations.some((item) => item.ruleId === "smtp_provider_unavailable" && item.triggered), "SMTP unavailable alert must trigger.");
  check(evaluations.some((item) => item.ruleId === "mail_allowlist_blocked" && item.triggered), "Allowlist blocked alert must trigger.");
  check(evaluations.some((item) => item.ruleId === "mail_header_injection" && item.triggered), "Header injection alert must trigger.");
  check(evaluations.some((item) => item.ruleId === "mail_retry_exhausted" && item.triggered), "Retry exhausted alert must trigger.");
  return { readinessRedacted: true, releaseGateMail: mailGate?.status, alertRulesVerified: true };
}

function safeEvent(eventType: string) {
  return {
    eventId: crypto.randomUUID(),
    eventType,
    category: "mail" as const,
    severity: "error" as const,
    timestamp: new Date().toISOString(),
    environment: "test" as const,
    release: "test+local",
    metadata: { provider: "SMTP", errorCategory: "test" }
  };
}

async function startMailpit(ports: { smtp: number; api: number }) {
  await docker([
    "run",
    "-d",
    "--name", containerName,
    "-p", `127.0.0.1:${ports.smtp}:1025`,
    "-p", `127.0.0.1:${ports.api}:8025`,
    image
  ]);
  check(true, "Disposable Mailpit container started.");
}

async function waitForMailpit(apiBase: string) {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      const response = await fetch(`${apiBase}/api/v1/messages`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        check(true, "Mailpit API is ready.");
        return;
      }
    } catch {
      // Startup can take a few seconds.
    }
    await sleep(1_000);
  }
  throw new Error("Disposable Mailpit did not become ready.");
}

async function messagesWithDetails(apiBase: string) {
  const list = await messageList(apiBase);
  const details = [];
  for (const message of list) {
    const id = message.ID ?? message.Id ?? message.id;
    if (!id) continue;
    const response = await fetch(`${apiBase}/api/v1/message/${encodeURIComponent(String(id))}`, { signal: AbortSignal.timeout(2_000) });
    details.push(response.ok ? await response.json() : message);
  }
  return details;
}

async function messageCount(apiBase: string) {
  return (await messageList(apiBase)).length;
}

async function messageList(apiBase: string) {
  const response = await fetch(`${apiBase}/api/v1/messages`, { signal: AbortSignal.timeout(2_000) });
  if (!response.ok) throw new Error("Mailpit message list failed.");
  const data = await response.json() as { messages?: unknown[]; Messages?: unknown[] };
  return (Array.isArray(data.messages) ? data.messages : Array.isArray(data.Messages) ? data.Messages : []) as Array<Record<string, unknown>>;
}

function setMailpitEnv(smtpPort: number) {
  Object.assign(process.env, {
    APP_ENV: "test",
    NODE_ENV: "test",
    PRESENTATION_MODE: "false",
    MAIL_PROVIDER: "SMTP",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort),
    SMTP_SECURE: "false",
    SMTP_REQUIRE_TLS: "false",
    SMTP_TIMEOUT_MS: "2000",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    MAIL_FROM_NAME: "Av. Rasit Sengun Test",
    MAIL_FROM_ADDRESS: "sender@example.test",
    MAIL_REPLY_TO: "reply@example.test",
    MAIL_RECIPIENT_ALLOWLIST: "allowed@example.test,cc@example.test,bcc@example.test",
    MAIL_DISPOSABLE_ACCEPTANCE_PASSED: "true"
  });
}

function restoreEnv(snapshot: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in snapshot)) delete process.env[key];
  }
  Object.assign(process.env, snapshot);
}

function printSummary(summary: Record<string, unknown>) {
  console.log("Disposable Mailpit acceptance summary");
  console.log("=====================================");
  console.log(JSON.stringify(summary, null, 2));
  console.log("No real SMTP provider, real recipient, secret, DB, storage or 3010 port was used.");
}

function assertLocalEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") throw new Error("Mailpit endpoint must be localhost only.");
}

async function freePort() {
  const net = await import("node:net");
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => {
        if ([3010, 3011].includes(port)) freePort().then(resolve, reject);
        else resolve(port);
      });
    });
  });
}

async function docker(args: string[]) {
  return execFile("docker", args, { windowsHide: true, maxBuffer: 1024 * 1024 * 8 });
}

async function cleanup() {
  await execFile("docker", ["rm", "-f", containerName], { windowsHide: true }).catch(() => null);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

void main().catch(async (error) => {
  console.error(error instanceof Error ? error.message.replaceAll(allowedTo, "[masked-email]") : "Mailpit acceptance failed.");
  process.exitCode = 1;
});
