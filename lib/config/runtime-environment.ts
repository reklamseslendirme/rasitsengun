export type AppRuntimeEnvironment =
  | "local_presentation"
  | "local_development"
  | "preview"
  | "staging"
  | "production"
  | "test";

const managedRuntimeKeys = ["VERCEL", "NETLIFY", "CF_PAGES", "RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME"] as const;

export function classifyRuntimeEnvironment(env: Record<string, string | undefined> = process.env): AppRuntimeEnvironment {
  const nodeEnv = normalize(env.NODE_ENV);
  const appEnv = normalize(env.APP_ENV);
  const vercelEnv = normalize(env.VERCEL_ENV);

  if (nodeEnv === "test" || appEnv === "test") return "test";
  if (appEnv === "production" || vercelEnv === "production") return "production";
  if (appEnv === "staging" || vercelEnv === "staging") return "staging";
  if (vercelEnv === "preview") return "preview";
  if (nodeEnv === "production") return "production";
  if (truthy(env.PRESENTATION_MODE) && nodeEnv !== "production" && !isManagedRuntime(env)) return "local_presentation";
  return "local_development";
}

export function isProductionRuntime(env: Record<string, string | undefined> = process.env) {
  return classifyRuntimeEnvironment(env) === "production";
}

export function shouldDisableIndexing(env: Record<string, string | undefined> = process.env) {
  const runtime = classifyRuntimeEnvironment(env);
  return runtime === "preview" || runtime === "staging" || runtime === "local_presentation" || runtime === "test";
}

export function isManagedRuntime(env: Record<string, string | undefined> = process.env) {
  return managedRuntimeKeys.some((key) => truthy(env[key]));
}

export function normalize(value: string | undefined) {
  return (value ?? "").trim().toLowerCase();
}

export function truthy(value: string | undefined) {
  return ["1", "true", "yes", "on"].includes(normalize(value));
}
