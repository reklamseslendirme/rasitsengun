import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { PublicationGateInput } from "../lib/editorial/publication-gate";

type CommandResult = { stdout: string; stderr: string; status: number | null };

const config = {
  composeFile: "docker-compose.pgvector-test.yml",
  composeProject: "rasit-editorial-persistence-postgres",
  containerName: "rasit-sengun-pgvector-test-db",
  volumeName: "rasit-sengun-pgvector-test-data",
  dbName: "rasit_pgvector_test",
  dbUser: "pgvector_test_user",
  dbPassword: "pgvector_test_password_2026",
  startPort: 55580,
  endPort: 55610
} as const;

async function main() {
  if (process.argv[2] === "worker") {
    await worker();
    return;
  }
  await parent();
}

async function parent() {
  const tempRoot = mkdtempSync(path.join(tmpdir(), "rasit-editorial-service-pg-"));
  let port: number = config.startPort;
  let postgresClientGenerated = false;
  try {
    assertSafeAmbientEnvironment();
    runCommand("docker", ["--version"], { label: "docker --version" });
    runCommand("docker", ["compose", "version"], { label: "docker compose version" });
    composeDown(port, true);
    port = await chooseFreePort(config.startPort, config.endPort);
    const databaseUrl = disposableDatabaseUrl(port);
    composeUp(port);
    await waitForContainerHealth();
    runNpx(["prisma", "migrate", "deploy", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres migration deploy");
    runNpx(["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"], databaseUrl, "postgres client generate");
    postgresClientGenerated = true;
    const result = runNpx(["tsx", "scripts/test-editorial-persistence-postgres.ts", "worker"], databaseUrl, "postgres persistence worker");
    process.stdout.write(result.stdout);
  } finally {
    composeDown(port, true);
    rmSync(tempRoot, { recursive: true, force: true });
    if (postgresClientGenerated) restoreSqliteClient();
    verifyDockerCleanup();
  }
}

async function worker() {
  const { PrismaClient, Role, IndexMode, KnowledgeSourceType } = await import("@prisma/client");
  const { createEditorialPersistenceService } = await import("../lib/editorial/persistence-service");
  const { EditorialPersistenceError } = await import("../lib/editorial/persistence-errors");
  const database = new PrismaClient();
  let checks = 0;

  try {
    const service = createEditorialPersistenceService(database);
    await database.user.createMany({
      data: [
        { id: "editorial_pg_service_admin", email: "editorial-pg-service-admin@example.test", role: Role.SUPER_ADMIN, name: "Editorial Admin" },
        { id: "editorial_pg_service_editor", email: "editorial-pg-service-editor@example.test", role: Role.EDITOR, name: "Editorial Editor" },
        { id: "editorial_pg_service_lawyer", email: "editorial-pg-service-lawyer@example.test", role: Role.LAWYER, name: "Editorial Lawyer" },
        { id: "editorial_pg_service_client", email: "editorial-pg-service-client@example.test", role: Role.CLIENT, name: "Editorial Client" }
      ]
    });
    const city = await database.city.create({ data: { name: "Rize", slug: "rize-editorial-pg", isActive: true } });
    const serviceArea = await database.serviceArea.create({
      data: {
        title: "Disposable PG Service",
        slug: "disposable-pg-service",
        shortDescription: "Disposable",
        longDescription: "Disposable",
        seoTitle: "Disposable PG Service",
        seoDescription: "Disposable PG service description.",
        faq: [],
        requiredDocuments: [],
        processSteps: [],
        relatedServices: []
      }
    });
    const landing = await database.cityServiceLanding.create({
      data: { cityId: city.id, serviceAreaId: serviceArea.id, slug: "disposable-pg-service", indexMode: IndexMode.INDEX, contentScore: 80, uniquenessScore: 70 }
    });
    const article = await database.article.create({
      data: { title: "Disposable PG Article", slug: "disposable-pg-article", excerpt: "Disposable", content: "Disposable", category: "Test" }
    });
    const note = await database.knowledgeDocument.create({
      data: { title: "Wrong petition", slug: "wrong-petition", content: "Wrong", sourceType: KnowledgeSourceType.NOTE }
    });

    const articleInitial = await service.createEditorialItemWithInitialRevision({
      contentFamily: "ARTICLE",
      target: { contentFamily: "ARTICLE", articleId: article.id },
      expectedTargetFamily: "ARTICLE",
      initialStatus: "IN_REVIEW",
      sourceType: "HUMAN",
      title: "Disposable PG Article",
      content: "Disposable PostgreSQL content.",
      contentHash: "pg-hash-v1",
      contentScore: 80,
      uniquenessScore: 70,
      actorUserId: "editorial_pg_service_editor",
      publicVisibilityAllowed: true
    });
    check(articleInitial.version === 1, "PostgreSQL initial transaction creates item.", () => { checks += 1; });

    await rejectsCode(
      service.createEditorialItemWithInitialRevision({
        contentFamily: "PETITION_TEMPLATE",
        target: { contentFamily: "PETITION_TEMPLATE", knowledgeDocumentId: note.id },
        expectedTargetFamily: "PETITION_TEMPLATE",
        initialStatus: "IDEA",
        sourceType: "HUMAN",
        title: "Wrong petition",
        content: "Wrong petition",
        contentHash: "wrong",
        actorUserId: "editorial_pg_service_editor",
        publicVisibilityAllowed: true
      }),
      "TARGET_FAMILY_MISMATCH",
      "Knowledge source family mismatch rejects."
    );

    const approved = await service.approveEditorialRevision({
      editorialItemId: articleInitial.editorialItemId,
      revisionId: articleInitial.revisionId ?? "",
      approvedByUserId: "editorial_pg_service_lawyer",
      expectedItemVersion: articleInitial.version
    });
    check(approved.status === "APPROVED", "PostgreSQL approval persists.", () => { checks += 1; });

    await rejectsCode(
      service.publishEditorialRevision({
        editorialItemId: articleInitial.editorialItemId,
        revisionId: articleInitial.revisionId ?? "",
        actorUserId: "editorial_pg_service_admin",
        expectedItemVersion: approved.version,
        publicationGateInput: gate("ARTICLE", { contentScore: 10 })
      }),
      "PUBLICATION_GATE_BLOCKED",
      "Gate fail prevents DB write."
    );
    check(await database.editorialPublication.count({ where: { editorialItemId: articleInitial.editorialItemId } }) === 0, "Gate failure leaves no publication.", () => { checks += 1; });

    const published = await service.publishEditorialRevision({
      editorialItemId: articleInitial.editorialItemId,
      revisionId: articleInitial.revisionId ?? "",
      actorUserId: "editorial_pg_service_admin",
      expectedItemVersion: approved.version,
      publicationGateInput: gate("ARTICLE")
    });
    check(published.status === "PUBLISHED", "PostgreSQL publish persists.", () => { checks += 1; });

    const appendA = service.appendEditorialRevision({
      editorialItemId: articleInitial.editorialItemId,
      expectedItemVersion: published.version,
      expectedCurrentRevisionNumber: 1,
      actorUserId: "editorial_pg_service_editor",
      sourceType: "HUMAN",
      title: "PG Article v2A",
      content: "Parallel A",
      contentHash: "pg-hash-v2a",
      contentScore: 80,
      uniquenessScore: 70
    });
    const appendB = service.appendEditorialRevision({
      editorialItemId: articleInitial.editorialItemId,
      expectedItemVersion: published.version,
      expectedCurrentRevisionNumber: 1,
      actorUserId: "editorial_pg_service_editor",
      sourceType: "HUMAN",
      title: "PG Article v2B",
      content: "Parallel B",
      contentHash: "pg-hash-v2b",
      contentScore: 80,
      uniquenessScore: 70
    });
    const settled = await Promise.allSettled([appendA, appendB]);
    check(settled.filter((result) => result.status === "fulfilled").length === 1, "Only one parallel append wins.", () => { checks += 1; });
    check(settled.filter((result) => result.status === "rejected").length === 1, "One parallel append returns conflict.", () => { checks += 1; });

    const landingInitial = await service.createEditorialItemWithInitialRevision({
      contentFamily: "PROGRAMMATIC_LANDING",
      target: { contentFamily: "PROGRAMMATIC_LANDING", cityServiceLandingId: landing.id },
      expectedTargetFamily: "PROGRAMMATIC_LANDING",
      initialStatus: "IN_REVIEW",
      sourceType: "HUMAN",
      title: "Disposable landing",
      content: "Disposable landing content.",
      contentHash: "landing-v1",
      contentScore: 80,
      uniquenessScore: 70,
      actorUserId: "editorial_pg_service_editor",
      publicVisibilityAllowed: true
    });
    const landingApproved = await service.approveEditorialRevision({
      editorialItemId: landingInitial.editorialItemId,
      revisionId: landingInitial.revisionId ?? "",
      approvedByUserId: "editorial_pg_service_lawyer",
      expectedItemVersion: landingInitial.version
    });
    const scheduled = await service.scheduleEditorialPublication({
      editorialItemId: landingInitial.editorialItemId,
      revisionId: landingInitial.revisionId ?? "",
      actorUserId: "editorial_pg_service_admin",
      expectedItemVersion: landingApproved.version,
      scheduledAt: new Date(Date.now() + 60_000),
      publicationGateInput: gate("PROGRAMMATIC_LANDING")
    });
    check(scheduled.status === "SCHEDULED", "PostgreSQL schedule persists.", () => { checks += 1; });
    check((await service.findDueScheduledPublications(new Date(Date.now() + 120_000), 5)).length === 1, "PostgreSQL due query returns scheduled item.", () => { checks += 1; });

    await database.$transaction(async (tx) => {
      await tx.auditLog.deleteMany({ where: { action: { startsWith: "editorial." } } });
      await tx.editorialPublication.deleteMany();
      await tx.editorialApproval.deleteMany();
      await tx.editorialTargetLink.deleteMany();
      await tx.editorialRevision.deleteMany();
      await tx.editorialItem.deleteMany();
      await tx.knowledgeDocument.deleteMany();
      await tx.cityServiceLanding.deleteMany();
      await tx.article.deleteMany();
      await tx.serviceArea.deleteMany();
      await tx.city.deleteMany();
      await tx.user.deleteMany({ where: { id: { startsWith: "editorial_pg_service_" } } });
    });
    check(await database.editorialItem.count() === 0, "Synthetic PostgreSQL rows are cleaned up.", () => { checks += 1; });
    console.log(`Editorial persistence PostgreSQL: PASS (${checks} checks).`);

    async function rejectsCode(promise: Promise<unknown>, code: InstanceType<typeof EditorialPersistenceError>["code"], message: string) {
      await assert.rejects(promise, (error: unknown) => error instanceof EditorialPersistenceError && error.code === code, message);
      checks += 1;
    }
  } finally {
    await database.$disconnect();
  }
}

function gate(contentFamily: PublicationGateInput["contentFamily"], overrides: Partial<PublicationGateInput> = {}): PublicationGateInput {
  return {
    workflowStatus: "APPROVED",
    legalApprovalPresent: true,
    approvedByUserIdPresent: true,
    approvedAtPresent: true,
    currentRevisionMatchesApprovedRevision: true,
    contentScore: 80,
    uniquenessScore: 70,
    sourceRequirementsSatisfied: true,
    legalRiskFlagsResolved: true,
    riskFlags: [],
    technicalSeoPassed: true,
    canonicalValid: true,
    schemaValid: true,
    slugValid: true,
    internalLinksValid: true,
    noindexRequested: false,
    scheduledAt: null,
    currentTime: new Date(),
    contentFamily,
    publicVisibilityAllowed: true,
    ...overrides
  };
}

function check(condition: unknown, message: string, onPass: () => void) {
  assert.ok(condition, message);
  onPass();
}

function assertSafeAmbientEnvironment() {
  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const value = process.env[key];
    if (!value || !/^postgres(?:ql)?:\/\//i.test(value)) continue;
    const parsed = new URL(value);
    assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), `${key} points to a non-local PostgreSQL host.`);
  }
}

async function chooseFreePort(start: number, end: number) {
  for (let port = start; port <= end; port += 1) {
    if (port === 3010 || port === 3011) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free disposable PostgreSQL port found in ${start}-${end}.`);
}

function isPortFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function disposableDatabaseUrl(port: number) {
  return `postgresql://${config.dbUser}:${config.dbPassword}@127.0.0.1:${port}/${config.dbName}?schema=public`;
}

function composeUp(port: number) {
  runDockerCompose(["up", "-d"], port, "docker compose up");
}

function composeDown(port: number, allowFailure: boolean) {
  const result = runDockerCompose(["down", "--volumes", "--remove-orphans"], port, "docker compose down", true);
  if (!allowFailure && result.status !== 0) throw new Error(`docker compose down failed.\n${result.stderr}`);
}

function runDockerCompose(args: string[], port: number, label: string, allowFailure = false) {
  return runCommand("docker", ["compose", "-f", config.composeFile, "-p", config.composeProject, ...args], {
    label,
    allowFailure,
    env: { PGVECTOR_TEST_PORT: String(port) }
  });
}

async function waitForContainerHealth() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 90_000) {
    const result = runCommand("docker", ["inspect", "-f", "{{.State.Health.Status}}", config.containerName], { label: "docker health", allowFailure: true });
    if (result.stdout.trim() === "healthy") return;
    await delay(1_500);
  }
  throw new Error("Disposable PostgreSQL container did not become healthy.");
}

function runNpx(args: string[], databaseUrl: string, label: string) {
  return runCommand(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    label,
    env: { DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, APP_ENV: "local", NODE_ENV: "test", PRESENTATION_MODE: "false" }
  });
}

function restoreSqliteClient() {
  runCommand(process.execPath, ["scripts/prisma-generate.cjs"], {
    label: "restore SQLite Prisma client",
    env: { DATABASE_URL: undefined, DIRECT_URL: undefined }
  });
}

function verifyDockerCleanup() {
  const containers = runCommand("docker", ["ps", "-a", "--filter", `name=${config.containerName}`, "--format", "{{.Names}}"], { label: "verify container cleanup" }).stdout;
  const volumes = runCommand("docker", ["volume", "ls", "--filter", `name=${config.volumeName}`, "--format", "{{.Name}}"], { label: "verify volume cleanup" }).stdout;
  assert.equal(containers.includes(config.containerName), false, "Disposable PostgreSQL container must be removed.");
  assert.equal(volumes.includes(config.volumeName), false, "Disposable PostgreSQL volume must be removed.");
}

function runCommand(
  command: string,
  args: string[],
  options: { label: string; env?: Record<string, string | undefined>; allowFailure?: boolean }
): CommandResult {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    shell: process.platform === "win32" && command.endsWith(".cmd")
  });
  const stdout = sanitize(result.stdout ?? "");
  const stderr = sanitize(result.stderr ?? "");
  if (result.error && !options.allowFailure) throw new Error(`${options.label} failed: ${result.error.message}`);
  if (typeof result.status === "number" && result.status !== 0 && !options.allowFailure) {
    throw new Error(`${options.label} exited with ${result.status}\n${stdout}\n${stderr}`.trim());
  }
  return { stdout, stderr, status: result.status };
}

function sanitize(value: string) {
  return value.replaceAll(config.dbPassword, "[redacted-test-password]").replace(/postgresql:\/\/[^@\s]+@127\.0\.0\.1:\d+\/[^\s]+/g, "postgresql://[redacted]@127.0.0.1:[port]/[database]");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? sanitize(error.message) : "Unknown editorial PostgreSQL persistence error.");
  process.exitCode = 1;
});
