/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const useShell = process.platform === "win32";

function run(executable, args, env = process.env, shell = useShell) {
  return spawnSync(executable, args, {
    cwd: process.cwd(),
    env,
    shell,
    stdio: "inherit"
  });
}

let status = 1;
try {
  const generate = run(npx, ["prisma", "generate", "--schema", "prisma/postgresql/schema.prisma"]);
  if (generate.status === 0) {
    const provision = run(npx, ["tsx", "scripts/provision-staging-admins.ts"]);
    status = typeof provision.status === "number" ? provision.status : 1;
  }
} finally {
  const restore = run(process.execPath, ["scripts/prisma-generate.cjs"], { ...process.env, DATABASE_URL: "", DIRECT_URL: "" }, false);
  if (restore.status !== 0) status = 1;
}

process.exit(status);
