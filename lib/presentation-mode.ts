export type PresentationRouteKind = "admin" | "panel";

export const presentationHeaderName = "x-presentation-route";

const demoClientEmail = "demo.client@example.test";

export function isPresentationModeEnabledForHost(host: string | null | undefined) {
  if (process.env.PRESENTATION_MODE?.trim().toLowerCase() !== "true") return false;
  if (process.env.NODE_ENV === "production") return false;
  if (isManagedProductionRuntime()) return false;
  return isLocalPresentationHost(host);
}

export function presentationRouteKind(pathname: string): PresentationRouteKind | null {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return "admin";
  if (pathname === "/panel" || pathname.startsWith("/panel/")) return "panel";
  return null;
}

export function demoClientPresentationEmail() {
  return demoClientEmail;
}

function isManagedProductionRuntime() {
  return Boolean(
    process.env.VERCEL ||
      process.env.NETLIFY ||
      process.env.CF_PAGES ||
      process.env.RENDER ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.FLY_APP_NAME
  );
}

function isLocalPresentationHost(host: string | null | undefined) {
  const hostname = normalizeHost(host);
  if (!hostname) return process.env.NODE_ENV !== "production";
  if (hostname === "localhost" || hostname === "0.0.0.0" || hostname === "::1") return true;
  if (hostname.startsWith("127.")) return true;
  if (hostname.endsWith(".local")) return true;
  return isPrivateIpv4(hostname);
}

function normalizeHost(host: string | null | undefined) {
  if (!host) return "";
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(1, value.indexOf("]"));
  return value.split(":")[0] ?? "";
}

function isPrivateIpv4(hostname: string) {
  const parts = hostname.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = parts;
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}
