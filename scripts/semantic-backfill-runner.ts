import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const requireForPatch = createRequire(import.meta.url);
const moduleLoader = requireForPatch("module") as { _load: (request: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = moduleLoader._load;
moduleLoader._load = (request, parent, isMain) => request === "server-only" ? {} : originalLoad(request, parent, isMain);

async function main() {
  const mode = (process.argv[2] ?? "plan").trim().toLowerCase();
  if (mode === "plan") {
    runTsx("scripts/semantic-backfill-plan.ts");
    return;
  }
  if (mode !== "mock") throw new Error(`Unsupported semantic backfill CLI mode: ${mode}`);

  const explicitUrl = process.env.SEMANTIC_BACKFILL_DATABASE_URL;
  if (explicitUrl) {
    const { assertDisposableSemanticBackfillDatabaseUrl } = await import("../lib/ai/semantic-backfill-runner");
    assertDisposableSemanticBackfillDatabaseUrl(explicitUrl);
  }

  // The existing project-scoped Docker runner owns URL creation, migration, cleanup and client restore.
  runTsx("scripts/test-pgvector-disposable.ts", "backfill");
}

function runTsx(script: string, ...args: string[]) {
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(command, ["tsx", script, ...args], {
    cwd: process.cwd(),
    env: process.env,
    encoding: "utf8",
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Semantic backfill ${args[0] ?? "plan"} command exited with ${result.status}.`);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Semantic backfill CLI failed.");
  process.exitCode = 1;
});
