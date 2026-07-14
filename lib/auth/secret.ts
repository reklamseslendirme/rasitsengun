const developmentSecret = "dev-secret-change-before-production";

export function authSecretBytes(env: NodeJS.ProcessEnv = process.env) {
  const configured = env.AUTH_SECRET?.trim();
  if (!configured && env.NODE_ENV === "production") {
    throw new Error("Authentication is not configured.");
  }
  return new TextEncoder().encode(configured || developmentSecret);
}
