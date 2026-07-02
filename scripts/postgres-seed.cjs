/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");

const schemaPath = "prisma/postgresql/schema.prisma";

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required for PostgreSQL seed.`);
  }
  return value;
}

function assertPostgresUrl(name, value) {
  if (!/^postgres(?:ql)?:\/\//i.test(value)) {
    throw new Error(`${name} must be a PostgreSQL connection URL.`);
  }
}

assertPostgresUrl("DATABASE_URL", requireEnv("DATABASE_URL"));
assertPostgresUrl("DIRECT_URL", requireEnv("DIRECT_URL"));

function run(args) {
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(command, args, {
    shell: process.platform === "win32",
    stdio: "inherit",
    env: process.env
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(typeof result.status === "number" ? result.status : 1);
  }
}

run(["prisma", "generate", "--schema", schemaPath]);
run(["tsx", "prisma/seed.ts"]);
