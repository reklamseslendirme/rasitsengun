/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");

const command = process.platform === "win32" ? "npx.cmd" : "npx";
const shell = process.platform === "win32";

function run(executable, args, env = process.env, useShell = shell) {
  return spawnSync(executable, args, {
    cwd: process.cwd(),
    env,
    shell: useShell,
    stdio: "inherit"
  });
}

let status = 1;
try {
  const generate = run(command, ["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"]);
  if (generate.status === 0) {
    const acceptance = run(command, ["tsx", "scripts/test-staging-postgres-acceptance.ts"]);
    status = typeof acceptance.status === "number" ? acceptance.status : 1;
  }
} finally {
  const restore = run(process.execPath, ["scripts/prisma-generate.cjs"], {
    ...process.env,
    DATABASE_URL: "",
    DIRECT_URL: ""
  }, false);
  if (restore.status !== 0) status = 1;
}

process.exit(status);
