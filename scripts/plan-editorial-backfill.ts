import { PrismaClient } from "@prisma/client";
import { planEditorialBackfill, renderEditorialBackfillPlanSummary } from "../lib/editorial/backfill-planner";

async function main() {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  if (!isLocalDisposableDatabase(databaseUrl)) {
    throw new Error("Backfill planner is disabled unless DATABASE_URL points to a local disposable SQLite/PostgreSQL database.");
  }
  const database = new PrismaClient();
  try {
    const plan = await planEditorialBackfill(database);
    console.log(renderEditorialBackfillPlanSummary(plan));
    if (process.argv.includes("--json")) console.log(JSON.stringify(plan, null, 2));
  } finally {
    await database.$disconnect();
  }
}

function isLocalDisposableDatabase(value: string) {
  if (value.startsWith("file:")) return !value.includes("dev.db");
  if (!/^postgres(?:ql)?:\/\//i.test(value)) return false;
  const parsed = new URL(value);
  return ["127.0.0.1", "localhost"].includes(parsed.hostname) && !["3000", "3010"].includes(parsed.port);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown editorial backfill planning error.");
  process.exitCode = 1;
});
