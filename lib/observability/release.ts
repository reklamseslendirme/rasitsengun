import { classifyRuntimeEnvironment } from "@/lib/config/runtime-environment";

export function releaseInfo(env: Record<string, string | undefined> = process.env) {
  const commit = safeReleaseValue(env.VERCEL_GIT_COMMIT_SHA) ?? safeReleaseValue(env.GIT_COMMIT);
  const version = safeReleaseValue(env.npm_package_version) ?? "0.1.0";
  return {
    environment: classifyRuntimeEnvironment(env),
    release: commit ? `${version}+${commit.slice(0, 12)}` : `${version}+unknown`
  };
}

function safeReleaseValue(value: string | undefined) {
  const clean = value?.trim();
  if (!clean || !/^[a-zA-Z0-9._-]{1,80}$/.test(clean)) return null;
  return clean;
}
